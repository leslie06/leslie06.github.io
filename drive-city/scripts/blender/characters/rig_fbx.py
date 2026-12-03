"""
An unrigged character model (an FBX from an AI generator, 2026-11-29, 「我自己生成了3d模型，是fbx文件，怎么集成到游戏里？」)
rigged with the game's skeleton: MPFB's `game_engine` rig (UE bone names, fingers, the one character/hero/Hero.ts and
character/Clips.ts drive), its joints moved onto the model, and the skin weights from Blender's bone heat.

  BLENDER_USER_RESOURCES=.cache/mpfb/user .scratch/bpyenv/bin/python3 scripts/blender/characters/rig_fbx.py -- \
    --fbx art/characters/taxi_driver.fbx --template .scratch/chars/tpl.blend --id taxidriver --out .scratch/chars/taxidriver.glb

`--template` is a .blend of any MPFB character (mpfb_char.py --blend): its rig, and its clothed body to measure
against. The model must stand in an A or T pose facing the front (-Y in Blender, which is the FBX importer's front).

How the joints are placed (both the template and the model are measured the same way):
  heights   piecewise linear between landmarks: the ground, the crotch (the lowest height with mesh between the
            legs), the tops of the shoulders; above the shoulders by the torso's
            ratio (a mohawk or a hat would stretch the head otherwise)
  across    a leg or torso joint keeps its place in the bounding box of its slice (that leg, or the torso)
  arms      along each arm's principal axis (the vertices outside the torso): its distance from the fingertips,
            scaled by the arm's length; the hand and fingers turned about that axis to lie in the model's hand
            (the twist that puts the finger joints closest to the mesh)
"""
import bpy, bmesh, sys, os, math, argparse
import numpy as np
from mathutils import Vector, Matrix, Quaternion
from mathutils.kdtree import KDTree

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
ap = argparse.ArgumentParser()
ap.add_argument("--fbx", required=True)
ap.add_argument("--template", required=True)
ap.add_argument("--id", required=True)
ap.add_argument("--out", required=True)
ap.add_argument("--height", type=float, default=1.80, help="the model's full height (with its hair), m")
ap.add_argument("--blend", default="")
ap.add_argument("--weights", default="heat", choices=["heat", "template"],
                help="heat: Blender's bone heat on a voxel-remeshed stand-in; template: the posed template body's")
ap.add_argument("--voxel", type=float, default=0.006, help="the stand-in's voxel size, m")
ap.add_argument("--arm-join", type=float, default=0.035,
                help="the model's arm: what past the cut joins the fingertips in steps under this, m (0: all past the cut)")
ap.add_argument("--arms-only", action="store_true", help="stop once the arms are placed (to check them)")
ap.add_argument("--decimate", type=int, default=0,
                help="collapse the model to about this many triangles first (2026-12-03: the leads came at 500k)")
a = ap.parse_args(argv)

bpy.ops.wm.open_mainfile(filepath=os.path.abspath(a.template))
arm = next(o for o in bpy.data.objects if o.type == "ARMATURE")
tpl_meshes = [o for o in bpy.data.objects if o.type == "MESH"]


def verts_of(objs, skip=r"(eyebrow|eyelash|low-poly|high-poly)"):
    import re
    dg = bpy.context.evaluated_depsgraph_get()
    out = []
    for o in objs:
        if re.search(skip, o.name):
            continue
        ev = o.evaluated_get(dg)
        me = ev.to_mesh()
        mw = o.matrix_world
        co = np.empty(len(me.vertices) * 3)
        me.vertices.foreach_get("co", co)
        co = co.reshape(-1, 3)
        co = co @ np.array(mw.to_3x3()).T + np.array(mw.translation)
        out.append(co)
        ev.to_mesh_clear()
    return np.concatenate(out)


T = verts_of(tpl_meshes)

# the model
before = set(bpy.data.objects)
bpy.ops.import_scene.fbx(filepath=os.path.abspath(a.fbx))
new = [o for o in bpy.data.objects if o not in before]
model_objs = [o for o in new if o.type == "MESH"]
for o in new:
    if o.type != "MESH":
        bpy.data.objects.remove(o, do_unlink=True)
bpy.ops.object.select_all(action="DESELECT")
for o in model_objs:
    o.select_set(True)
bpy.context.view_layer.objects.active = model_objs[0]
if len(model_objs) > 1:
    bpy.ops.object.join()
model = bpy.context.view_layer.objects.active
model.parent = None
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
# weld coincident vertices (generators split them along UV seams): bone heat needs a connected surface
bm = bmesh.new(); bm.from_mesh(model.data)
bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
bm.to_mesh(model.data); bm.free()
model.data.calc_loop_triangles()
if a.decimate and len(model.data.loop_triangles) > a.decimate:
    n0 = len(model.data.loop_triangles)
    dm = model.modifiers.new("dec", "DECIMATE")
    dm.decimate_type = "COLLAPSE"
    dm.ratio = a.decimate / n0
    dm.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier=dm.name)
    model.data.calc_loop_triangles()
    print(f"[rig_fbx] decimated {n0} -> {len(model.data.loop_triangles)} triangles")

M = np.array([v.co[:] for v in model.data.vertices])
lo, hi = M.min(0), M.max(0)
k = a.height / (hi[2] - lo[2])
M = (M - np.array([(lo[0] + hi[0]) / 2, 0, lo[2]])) * k
# centre the depth on the hips (the template's pelvis is at y ~ 0)


def sl(P, z, h=0.012, pred=None):
    m = np.abs(P[:, 2] - z) < h
    S = P[m]
    if pred is not None and len(S):
        S = S[pred(S)]
    return S


def crotch(P):
    top = P[:, 2].max()
    for z in np.arange(0.25 * top, 0.65 * top, 0.004):
        if len(sl(P, z, 0.004, lambda S: np.abs(S[:, 0]) < 0.012)):
            return z
    raise RuntimeError("no crotch")


def torso_half(S):
    """Half-width of the torso in slice S: |x| from 0 up to the first gap over 3 cm (a sparse mesh has small ones)."""
    ax = np.sort(np.abs(S[:, 0]))
    if not len(ax):
        return 0.0
    gaps = np.where(np.diff(ax) > 0.03)[0]
    return ax[gaps[0]] if len(gaps) else ax[-1]


def neck(P, cz):
    """The tops of the shoulders (the highest point 12-17 cm out from the middle): a collar, a scarf or long hair
    hide the neck's narrowest point (a high jacket collar put it at the mouth), the shoulder line stays."""
    S = P[(np.abs(np.abs(P[:, 0]) - 0.145) < 0.025) & (P[:, 2] > cz)]
    # the arms of a T pose reach out there too: the shoulders are the top of the mass, not a stray vertex
    return np.percentile(S[:, 2], 99.5)


cz_t = crotch(T)
nz_t = neck(T, cz_t)
yc = sl(M, crotch(M) + 0.04)[:, 1]
M[:, 1] -= (yc.min() + yc.max()) / 2 - (lambda S: (S[:, 1].min() + S[:, 1].max()) / 2)(sl(T, cz_t + 0.04))
cz_m = crotch(M)
nz_m = neck(M, cz_m)
print(f"[rig_fbx] template crotch {cz_t:.3f} shoulders {nz_t:.3f}; model crotch {cz_m:.3f} shoulders {nz_m:.3f} (scale {k:.4f})")
kt = (nz_m - cz_m) / (nz_t - cz_t)


def zmap(z):
    if z <= cz_t:
        return z * cz_m / cz_t
    if z <= nz_t:
        return cz_m + (z - cz_t) * kt
    return nz_m + (z - nz_t) * kt


def bbox(S):
    return S.min(0), S.max(0)


def rel_map(p, region, side=0):
    """p's place in its slice's box (the template's) -> the same place in the model's slice."""
    z_t, z_m = p[2], zmap(p[2])
    def pick(P, z):
        if region == "leg":
            return sl(P, z, 0.012, lambda S: S[:, 0] * side > 0)
        S = sl(P, z, 0.012)
        hw = torso_half(S)
        return S[np.abs(S[:, 0]) <= hw + 1e-6]
    St, Sm = pick(T, z_t), pick(M, z_m)
    if len(St) < 4 or len(Sm) < 4:
        return np.array([p[0] * kt, p[1] * kt, z_m])
    (a0, a1), (b0, b1) = bbox(St), bbox(Sm)
    r = (p[:2] - a0[:2]) / np.maximum(a1[:2] - a0[:2], 1e-4)
    xy = b0[:2] + r * (b1[:2] - b0[:2])
    return np.array([xy[0], xy[1], z_m])


def arm_axis(P, side, cz, nz, join=0.0):
    # outside 45% of the reach to the fingertips: the forearm, the hand and the outer upper arm, clear of the chest
    # in both (the same cut on both, so their lengths compare)
    cut = 0.45 * (P[:, 0] * side).max()
    A = P[(P[:, 0] * side > cut) & (P[:, 2] > cz - 0.2)]
    if join:
        # the model's: only what joins the fingertips in steps under `join` (2026-12-03, the leads): wide cargo
        # trousers' side pockets and hanging straps reach past the cut too, and pulled the axis - her wrist came out in
        # her hip, 20 cm in. Not the template's (its arm and chest join within a step: the cut alone has served it).
        from scipy.spatial import cKDTree
        tr = cKDTree(A)
        seen = np.zeros(len(A), bool)
        front = [int(np.argmax(A[:, 0] * side))]
        seen[front] = True
        while front:
            front = list({j for js in tr.query_ball_point(A[front], join) for j in js if not seen[j]})
            seen[front] = True
        print(f"[rig_fbx] arm {'l' if side > 0 else 'r'}: {int(seen.sum())} of {len(A)} vertices past the cut join the fingertips")
        A = A[seen]
    c = A.mean(0)
    _, _, vt = np.linalg.svd(A - c, full_matrices=False)
    ax = vt[0]
    if ax[0] * side - ax[2] < 0:
        ax = -ax
    t = (A - c) @ ax
    return A, c, ax, t.min(), t.max()


bones = {b.name: (np.array((arm.matrix_world @ b.head_local)[:]), np.array((arm.matrix_world @ b.tail_local)[:])) for b in arm.data.bones}
placed = {}
LEG = ("thigh", "calf", "foot", "ball")
HAND = ("hand", "thumb", "index", "middle", "ring", "pinky")
ARM = ("upperarm", "lowerarm", "hand", "thumb", "index", "middle", "ring", "pinky")
kd = KDTree(len(M))
for i, v in enumerate(M):
    kd.insert(v, i)
kd.balance()

for name, (h, t) in bones.items():
    if name == "Root":
        placed[name] = (h * 0, t)
        continue
    side = 1 if name.endswith("_l") else -1 if name.endswith("_r") else 0
    if name.startswith(ARM):
        continue
    out = []
    for p in (h, t):
        if name.startswith(LEG) and p[2] < cz_t:
            out.append(rel_map(p, "leg", side))
        else:
            out.append(rel_map(p, "torso"))
    placed[name] = tuple(out)

# The arms, on the model itself (the template's A pose bends its forearms forward, the model's may hang straight: its
# joints' offsets from the arm's line do not carry over):
#   shoulder  its place in the box of the whole slice at its height (the arms' tops included)
#   wrist     its distance back from the fingertips along the arm's axis, scaled by the arm's length
#   elbow     on the line from shoulder to wrist at the template's share of the arm, both moved to the centre of the
#             arm's cross-section there
#   hand      the template's hand and fingers turned from its forearm's direction to the model's, scaled, then about the
#             forearm to the twist that puts the finger joints closest to the mesh (the palm's way round)
def full_rel(p):
    z_t, z_m = p[2], zmap(p[2])
    St, Sm = sl(T, z_t, 0.012), sl(M, z_m, 0.012)
    (a0, a1), (b0, b1) = bbox(St), bbox(Sm)
    r = (p[:2] - a0[:2]) / np.maximum(a1[:2] - a0[:2], 1e-4)
    xy = b0[:2] + r * (b1[:2] - b0[:2])
    return np.array([xy[0], xy[1], z_m])


def centre(A, p, d, reach=0.09):
    near = A[(np.abs((A - p) @ d) < 0.015) & (np.linalg.norm(A - p, axis=1) < reach)]
    return (near.min(0) + near.max(0)) / 2 if len(near) > 6 else p


turn = {}
for side, s in (("l", 1), ("r", -1)):
    _, ct, axt, tmin_t, tmax_t = arm_axis(T, s, cz_t, nz_t)
    Am, cm, axm, tmin_m, tmax_m = arm_axis(M, s, cz_m, nz_m, a.arm_join)
    ka = (tmax_m - tmin_m) / (tmax_t - tmin_t)
    S_t, E_t, W_t = bones["upperarm_" + side][0], bones["lowerarm_" + side][0], bones["hand_" + side][0]
    S_m = full_rel(S_t)
    u_w = tmax_t - (W_t - ct) @ axt
    W_m = centre(Am, cm + axm * (tmax_m - u_w * ka), axm)
    f = np.linalg.norm(E_t - S_t) / (np.linalg.norm(E_t - S_t) + np.linalg.norm(W_t - E_t))
    sw = (W_m - S_m) / np.linalg.norm(W_m - S_m)
    E_m = centre(Am, S_m + f * (W_m - S_m), sw)
    W_m = centre(Am, W_m, (W_m - E_m) / np.linalg.norm(W_m - E_m))
    fa = Vector(W_m - E_m).normalized()
    Rf = Vector(W_t - E_t).normalized().rotation_difference(fa).to_matrix()
    hand = [n for n in bones if n.startswith(HAND) and n.endswith("_" + side)]
    fing = [n for n in hand if not n.startswith("hand")]
    def put(p, th):
        return W_m + np.array((Matrix.Rotation(th, 3, fa) @ Rf @ Vector((p - W_t) * ka))[:])
    best, bt = 1e9, 0.0
    for deg in range(0, 360, 5):
        th = math.radians(deg)
        sc = sum(kd.find(put(p, th))[2] for n in fing for p in bones[n])
        if sc < best:
            best, bt = sc, th
    turn[side] = Matrix.Rotation(bt, 3, fa) @ Rf
    for n in hand:
        placed[n] = (put(bones[n][0], bt), put(bones[n][1], bt))
    placed["upperarm_" + side] = (S_m, E_m)
    placed["lowerarm_" + side] = (E_m, W_m)
    cl = "clavicle_" + side
    placed[cl] = (placed[cl][0] if cl in placed else rel_map(bones[cl][0], "torso"), S_m)
    print(f"[rig_fbx] arm {side}: shoulder {np.round(S_m, 3)}, elbow {np.round(E_m, 3)}, wrist {np.round(W_m, 3)}; "
          f"hand x{ka:.3f} turned {math.degrees(bt):.0f} deg, finger joints {best / (2 * len(fing)) * 100:.1f} cm from the skin")

if a.arms_only:
    sys.exit(0)

# Skin weights: the template's own (MPFB's, on its body, clothes and hair) carried over. Its body is first posed onto
# the model - every bone turned and stretched to its new place, the body deforming with it - then each of the model's
# vertices takes the weights of the nearest point on that posed body's surface. (Blender's bone heat fails on generated
# meshes: open, in many pieces.)
bpy.ops.object.select_all(action="DESELECT")
arm.select_set(True)
bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode="POSE")
def depth(b):
    d = 0
    while b.parent:
        b, d = b.parent, d + 1
    return d
for pb in sorted(arm.pose.bones, key=lambda p: depth(p.bone)):
    n = pb.name
    if n not in placed or n == "Root":
        continue
    h0, t0 = Vector(bones[n][0]), Vector(bones[n][1])
    h1, t1 = Vector(placed[n][0]), Vector(placed[n][1])
    q = (t0 - h0).rotation_difference(t1 - h1)
    rot = (q.to_matrix() @ pb.bone.matrix_local.to_3x3()).normalized()
    sy = (t1 - h1).length / max((t0 - h0).length, 1e-6)
    pb.matrix = Matrix.LocRotScale(h1, rot, Vector((1, sy, 1)))
    bpy.context.view_layer.update()
bpy.ops.object.mode_set(mode="OBJECT")
dg = bpy.context.evaluated_depsgraph_get()
import re
src_objs = []
for o in tpl_meshes:
    if re.search(r"(eyebrow|eyelash|low-poly|high-poly)", o.name):
        continue
    me = bpy.data.meshes.new_from_object(o.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
    so = bpy.data.objects.new("wsrc." + o.name, me)
    bpy.context.scene.collection.objects.link(so)
    so.matrix_world = o.matrix_world
    for g in o.vertex_groups:
        if g.name not in so.vertex_groups:
            so.vertex_groups.new(name=g.name)
    src_objs.append(so)
bpy.ops.object.select_all(action="DESELECT")
for so in src_objs:
    so.select_set(True)
bpy.context.view_layer.objects.active = src_objs[0]
bpy.ops.object.join()
wsrc = bpy.context.view_layer.objects.active
for pb in arm.pose.bones:
    pb.matrix_basis = Matrix()

# the rest pose onto the model
bpy.ops.object.select_all(action="DESELECT")
arm.select_set(True)
bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode="EDIT")
eb = arm.data.edit_bones
for n, (h, t) in placed.items():
    eb[n].use_connect = False
for n, (h, t) in placed.items():
    eb[n].head = Vector(h)
for n, (h, t) in placed.items():
    eb[n].tail = Vector(t)
# keep the chains joined: a child that starts at its parent's end in the template starts at it here too
for b in eb:
    if b.parent and (Vector(bones[b.name][0]) - Vector(bones[b.parent.name][1])).length < 1e-4:
        b.head = b.parent.tail
# each bone's roll turned with it: an arm's by the arm's turn (the hand turned about its axis to the model's palm: the
# fingers have to curl towards it), the rest by their own change of direction
for b in eb:
    z0 = arm.data.bones[b.name].matrix_local.to_3x3().col[2]
    side = b.name[-1] if b.name.startswith(ARM) else None
    if side in turn and b.name.startswith(HAND):
        b.align_roll(turn[side] @ z0)
    else:
        h0, t0 = Vector(bones[b.name][0]), Vector(bones[b.name][1])
        b.align_roll((t0 - h0).rotation_difference(b.tail - b.head) @ z0)
bpy.ops.object.mode_set(mode="OBJECT")
arm.data.bones["Root"].use_deform = False

for o in tpl_meshes:
    bpy.data.objects.remove(o, do_unlink=True)
# the model's vertices as measured
model.data.vertices.foreach_set("co", M.ravel())
model.data.update()
model.name = f"{a.id}.body"
for i, m in enumerate(model.data.materials):
    if m:
        m.name = f"{a.id}.body" if i == 0 else f"{a.id}.body{i}"

deform = {b.name for b in arm.data.bones if b.use_deform}
for g in wsrc.vertex_groups:
    if g.name in deform and g.name not in model.vertex_groups:
        model.vertex_groups.new(name=g.name)

# Bone heat (Baran & Popovic's, what Blender's "automatic weights" do - which fails in the pip bpy build, even on MPFB's
# own clean body): on a stand-in - the model voxel-remeshed into one closed skin, as heat needs - each bone's weight
# solves (K + M H) w = M H p (K the cotangent Laplacian, M the vertex areas, H = 1/d^2 to the nearest bone the vertex
# can see in a straight line inside the body, p = 1 for that bone); the model's vertices then take the weights of the
# nearest point on the stand-in. Heat knows what a bone can see: a bulky jacket's sides under the arms stay with the
# chest. (The posed template's weights carried over by nearest surface gave a jacket wider than the template's suit
# to the upper arms: its front caved in as an arm came up. They remain as `--weights template`.)
def heat_weights(model, arm, voxel):
    import scipy.sparse as sp
    from scipy.sparse.linalg import splu
    from mathutils.bvhtree import BVHTree
    px = bpy.data.objects.new("heatproxy", model.data.copy())
    bpy.context.scene.collection.objects.link(px)
    rm = px.modifiers.new("vox", "REMESH")
    rm.mode = "VOXEL"
    rm.voxel_size = voxel
    bpy.ops.object.select_all(action="DESELECT")
    px.select_set(True)
    bpy.context.view_layer.objects.active = px
    bpy.ops.object.modifier_apply(modifier=rm.name)
    bm = bmesh.new(); bm.from_mesh(px.data)
    bmesh.ops.triangulate(bm, faces=bm.faces)
    bm.verts.ensure_lookup_table()
    V = np.array([v.co[:] for v in bm.verts])
    F = np.array([[v.index for v in f.verts] for f in bm.faces])
    bm.free()
    bpy.data.objects.remove(px, do_unlink=True)
    n = len(V)
    # cotangent stiffness and lumped areas
    K = sp.csr_matrix((n, n))
    rows, cols, vals = [], [], []
    area = np.zeros(n)
    for i in range(3):
        a, b, c = F[:, i], F[:, (i + 1) % 3], F[:, (i + 2) % 3]
        u, v = V[b] - V[a], V[c] - V[a]
        cr = np.linalg.norm(np.cross(u, v), axis=1)
        cot = np.einsum("ij,ij->i", u, v) / np.maximum(cr, 1e-12)
        # the angle at a faces edge b-c
        rows += [b, c, b, c]; cols += [c, b, b, c]; vals += [-0.5 * cot, -0.5 * cot, 0.5 * cot, 0.5 * cot]
        np.add.at(area, a, cr / 6)
    K = sp.csr_matrix((np.concatenate(vals), (np.concatenate(rows), np.concatenate(cols))), shape=(n, n))
    segs = [(b.name, np.array(b.head_local[:]), np.array(b.tail_local[:])) for b in arm.data.bones if b.use_deform]
    B = len(segs)
    D = np.empty((n, B)); Q = np.empty((n, B, 3))
    for j, (_, h, t) in enumerate(segs):
        d = t - h
        u = np.clip(((V - h) @ d) / max(d @ d, 1e-12), 0, 1)
        Q[:, j] = h + u[:, None] * d
        D[:, j] = np.linalg.norm(V - Q[:, j], axis=1)
    tree = BVHTree.FromPolygons([tuple(x) for x in V], [tuple(f) for f in F])
    order = np.argsort(D, axis=1)[:, :4]
    H = np.zeros(n); P = sp.lil_matrix((n, B))
    for i in range(n):
        for j in order[i]:
            q, d = Q[i, j], D[i, j]
            if d < 1e-6:
                break
            o = Vector(V[i]); dirv = Vector(q - V[i]) / d
            hit = tree.ray_cast(o + dirv * (voxel * 0.6), dirv, d - voxel * 0.6)
            if hit[0] is None:
                break
        else:
            j = order[i][0]   # nothing visible (a crease): the nearest
        H[i] = 1.0 / max(D[i, j], voxel) ** 2
        P[i, j] = 1.0
    MH = sp.diags(area * H)
    lu = splu((K + MH).tocsc())
    rhs = (MH @ P.tocsc()).toarray()
    Wp = np.clip(np.column_stack([lu.solve(rhs[:, j]) for j in range(B)]), 0, 1)
    print(f"[rig_fbx] bone heat on a {n}-vertex stand-in ({voxel * 1000:.0f} mm voxels)")
    # the model's vertices: the nearest point on the stand-in, its triangle's weights by barycentric coordinates
    Mv = np.array([v.co[:] for v in model.data.vertices])
    out = np.empty((len(Mv), B))
    for i, p in enumerate(Mv):
        loc, _, fi, _ = tree.find_nearest(Vector(p))
        a_, b_, c_ = V[F[fi]]
        v0, v1, v2 = b_ - a_, c_ - a_, np.array(loc[:]) - a_
        d00, d01, d11, d20, d21 = v0 @ v0, v0 @ v1, v1 @ v1, v2 @ v0, v2 @ v1
        den = d00 * d11 - d01 * d01
        if abs(den) < 1e-18:
            w = np.array([1.0, 0, 0])
        else:
            y = (d11 * d20 - d01 * d21) / den; z = (d00 * d21 - d01 * d20) / den
            w = np.clip(np.array([1 - y - z, y, z]), 0, 1)
        out[i] = w @ Wp[F[fi]]
    return [x[0] for x in segs], out


if a.weights == "heat":
    names, Wm = heat_weights(model, arm, a.voxel)
    # Hands hanging by the hips (2026-12-03, the leads): in the voxel stand-in a hand within a voxel of a trouser
    # pocket or a hanging strap fuses to it, and heat runs from the hand into the hip - the strap swung up with the arm
    # when she ran (~3300 vertices each). A vertex whose nearest bone is a leg's, the pelvis or the low spine keeps
    # no forearm, hand or finger weight.
    import re as _re
    Mv = np.array([v.co[:] for v in model.data.vertices])
    Dn = np.empty((len(Mv), len(names)))
    bl = {b.name: b for b in arm.data.bones}
    for j, nm in enumerate(names):
        h, t = np.array(bl[nm].head_local[:]), np.array(bl[nm].tail_local[:])
        d = t - h
        u = np.clip(((Mv - h) @ d) / max(d @ d, 1e-12), 0, 1)
        Dn[:, j] = np.linalg.norm(Mv - (h + u[:, None] * d), axis=1)
    body = np.array([bool(_re.search(r"(thigh|calf|pelvis|spine_01)", nm)) for nm in names])
    hand = np.array([bool(_re.search(r"(lowerarm|hand|thumb|index|middle|ring|pinky)", nm)) for nm in names])
    leak = body[np.argmin(Dn, 1)] & (Wm[:, hand].sum(1) > 1e-3)
    Wm[np.ix_(leak, hand)] = 0
    print(f"[rig_fbx] {int(leak.sum())} hip and leg vertices lost their forearm and hand weights")
    for g in list(model.vertex_groups):
        model.vertex_groups.remove(g)
    groups = {nm: model.vertex_groups.new(name=nm) for nm in names}
    for j, nm in enumerate(names):
        col = Wm[:, j]
        idx = np.where(col > 1e-3)[0]
        # one add() per distinct weight: quantised to 1/1024
        qv = np.round(col[idx] * 1024).astype(int)
        for val in np.unique(qv):
            groups[nm].add(idx[qv == val].tolist(), float(val) / 1024, "REPLACE")
else:
    mod = model.modifiers.new("wt", "DATA_TRANSFER")
    mod.object = wsrc
    mod.use_vert_data = True
    mod.data_types_verts = {"VGROUP_WEIGHTS"}
    mod.vert_mapping = "POLYINTERP_NEAREST"
    mod.layers_vgroup_select_src = "ALL"
    mod.layers_vgroup_select_dst = "NAME"
    bpy.ops.object.select_all(action="DESELECT")
    model.select_set(True)
    bpy.context.view_layer.objects.active = model
    bpy.ops.object.modifier_apply(modifier=mod.name)
bpy.data.objects.remove(wsrc, do_unlink=True)

# at most four bones a vertex, normalised; a vertex with none (should not happen) takes its nearest neighbour's
vg_names = {g.index: g.name for g in model.vertex_groups}
W = [dict((vg_names[g.group], g.weight) for g in v.groups if g.weight > 1e-3 and vg_names[g.group] in deform) for v in model.data.vertices]
have = [i for i, w in enumerate(W) if w]
kw = KDTree(len(have))
for j, i in enumerate(have):
    kw.insert(M[i], j)
kw.balance()
fixed = 0
for i, w in enumerate(W):
    if not w:
        _, j, _ = kw.find(M[i])
        W[i] = dict(W[have[j]])
        fixed += 1
for g in list(model.vertex_groups):
    model.vertex_groups.remove(g)
groups = {}
for i, w in enumerate(W):
    top = sorted(w.items(), key=lambda x: -x[1])[:4]
    s_ = sum(x[1] for x in top)
    for n, x in top:
        g = groups.get(n) or groups.setdefault(n, model.vertex_groups.new(name=n))
        g.add([i], x / s_, "REPLACE")
model.parent = arm
am = model.modifiers.new("Armature", "ARMATURE")
am.object = arm
print(f"[rig_fbx] {len(M)} vertices, {fixed} without weights took a neighbour's, {len(groups)} bones weigh")

arm.name = a.id
if a.blend:
    bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(a.blend))
os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
bpy.ops.object.select_all(action="SELECT")
bpy.ops.export_scene.gltf(filepath=os.path.abspath(a.out), export_format="GLB", use_selection=False,
                          export_apply=True, export_morph=False, export_skins=True, export_animations=False,
                          export_yup=True, export_image_format="AUTO")
me = model.data
me.calc_loop_triangles()
print(f"[rig_fbx] {a.id}: {len(me.loop_triangles)} triangles -> {a.out}")
