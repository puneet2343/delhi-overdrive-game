"""Give an unrigged person model (scan / AI mesh in a T- or A-pose) the skeleton of a rigged donor (run in Blender, no window):
  blender -b -P tools/people_rig.py -- <unrigged.glb> <donor_prepared.glb> <out.glb> [flip]
- scales the donor to the target's height and lines up the feet and the body centre
- turns the donor's upper arms to the target's arm angle (T-pose vs A-pose), then makes that the rest pose
- copies the skin weights from the donor's surface to the nearest point of the target (Data Transfer)
- writes the target mesh bound to the donor skeleton; run tools/people_prep.py on the result as usual
flip: the target faces the other way from the donor (turned 180 degrees first)
"""
import bpy, sys, math
from mathutils import Vector, Matrix

argv = sys.argv[sys.argv.index('--') + 1:]
src, donor_f, dst = argv[0], argv[1], argv[2]
flip = len(argv) > 3 and argv[3] == 'flip'

bpy.ops.wm.read_factory_settings(use_empty=True)

def load(path):
  before = set(bpy.data.objects)
  bpy.ops.import_scene.gltf(filepath=path)
  return [o for o in bpy.data.objects if o not in before]

def world_box(objs):
  pts = [o.matrix_world @ Vector(c) for o in objs if o.type == 'MESH' for c in o.bound_box]
  lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
  hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
  return lo, hi

def apply_all(objs):
  bpy.ops.object.select_all(action='DESELECT')
  for o in objs: o.select_set(True)
  bpy.context.view_layer.objects.active = objs[0]
  bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

# ---------- target: join all meshes, put feet at z=0, centre on x/y
tgt_objs = load(src)
tm = [o for o in tgt_objs if o.type == 'MESH']
for o in tgt_objs:   # unparent, keep world transforms
  if o.parent:
    mw = o.matrix_world.copy(); o.parent = None; o.matrix_world = mw
bpy.ops.object.select_all(action='DESELECT')
for o in tm: o.select_set(True)
bpy.context.view_layer.objects.active = tm[0]
if len(tm) > 1: bpy.ops.object.join()
T = bpy.context.view_layer.objects.active
for o in list(bpy.data.objects):
  if o != T: bpy.data.objects.remove(o, do_unlink=True)
apply_all([T])
if flip:
  T.rotation_euler = (0, 0, math.pi); apply_all([T])
lo, hi = world_box([T])
T.location = (-(lo.x + hi.x) / 2, -(lo.y + hi.y) / 2, -lo.z); apply_all([T])
lo, hi = world_box([T]); th = hi.z - lo.z

# ---------- donor: armature + its mesh, same height, same place
d_objs = load(donor_f)
arm = next(o for o in d_objs if o.type == 'ARMATURE')
dm = max((o for o in d_objs if o.type == 'MESH'), key=lambda o: len(o.data.vertices))
for o in d_objs:
  if o.parent and o.parent.type != 'ARMATURE':
    mw = o.matrix_world.copy(); o.parent = None; o.matrix_world = mw
dlo, dhi = world_box([dm]); dh = dhi.z - dlo.z
k = th / dh
top = arm
while top.parent: top = top.parent
top.scale = top.scale * k
bpy.context.view_layer.update()
dlo, dhi = world_box([dm])
top.location += Vector((-(dlo.x + dhi.x) / 2, -(dlo.y + dhi.y) / 2, -dlo.z))
bpy.context.view_layer.update()

# ---------- arm angle: donor upper arm turned so its shoulder->hand line points at the target's hand
def bone_world(b, tail=False):
  return arm.matrix_world @ (b.tail_local if tail else b.head_local)
pb = arm.pose.bones
def find(name):
  for b in pb:
    if b.name == name or b.name.endswith(':' + name): return b
  return None
verts = [T.matrix_world @ v.co for v in T.data.vertices]
for side, sgn in (('Left', 1), ('Right', -1)):
  ua, hand = find(side + 'Arm'), find(side + 'Hand')
  if not ua or not hand: continue
  sh = bone_world(ua.bone)
  dh_ = bone_world(hand.bone, True)
  # which side of the donor is this arm on (+x or -x in Blender)?
  s = 1 if sh.x > 0 else -1
  # target hand: the point on that side furthest from the shoulder, above knee height (works for T-, A- and arms-down)
  cand = [v for v in verts if v.z > th * 0.36 and v.x * s > abs(sh.x) * 0.7]
  if not cand: print('arm', side, 'no vertices'); continue
  far = max(cand, key=lambda v: (v - sh).length)
  a = (dh_ - sh).normalized(); b = (far - sh).normalized()
  q = a.rotation_difference(b)
  # rotate the bone in world space about its head
  mw = arm.matrix_world.to_3x3().inverted()
  qa = (mw @ q.to_matrix() @ arm.matrix_world.to_3x3()).to_quaternion()
  ua.rotation_mode = 'QUATERNION'
  rest = ua.bone.matrix_local.to_3x3()
  ua.rotation_quaternion = (rest.inverted() @ qa.to_matrix() @ rest).to_quaternion() @ ua.rotation_quaternion
  bpy.context.view_layer.update()
  print('arm', side, 'turned', round(math.degrees(a.angle(b)), 1), 'deg', 'shoulder', tuple(round(x, 2) for x in sh), 'donor hand', tuple(round(x, 2) for x in dh_), 'target hand', tuple(round(x, 2) for x in far))

# make the posed donor the new rest: bake the donor mesh, apply the pose as rest
bpy.ops.object.select_all(action='DESELECT'); dm.select_set(True); bpy.context.view_layer.objects.active = dm
for md in list(dm.modifiers):
  if md.type == 'ARMATURE': bpy.ops.object.modifier_apply(modifier=md.name)
bpy.ops.object.select_all(action='DESELECT'); arm.select_set(True); bpy.context.view_layer.objects.active = arm
bpy.ops.object.mode_set(mode='POSE'); bpy.ops.pose.select_all(action='SELECT'); bpy.ops.pose.armature_apply(selected=False)
bpy.ops.object.mode_set(mode='OBJECT')
# bake the scale into the armature (bones, not object scale)
bpy.ops.object.select_all(action='DESELECT')
for o in (top, arm, dm): o.select_set(True)
bpy.context.view_layer.objects.active = arm
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

# ---------- weights: nearest surface of the donor
for g in dm.vertex_groups:
  if g.name not in T.vertex_groups: T.vertex_groups.new(name=g.name)
bpy.ops.object.select_all(action='DESELECT'); T.select_set(True); bpy.context.view_layer.objects.active = T
dt = T.modifiers.new('dt', 'DATA_TRANSFER')
dt.object = dm; dt.use_vert_data = True; dt.data_types_verts = {'VGROUP_WEIGHTS'}
dt.vert_mapping = 'POLYINTERP_NEAREST'; dt.layers_vgroup_select_src = 'ALL'; dt.layers_vgroup_select_dst = 'NAME'
bpy.ops.object.modifier_apply(modifier='dt')
bpy.ops.object.mode_set(mode='WEIGHT_PAINT')
bpy.ops.object.vertex_group_smooth(group_select_mode='ALL', factor=0.5, repeat=2)
bpy.ops.object.vertex_group_limit_total(limit=4)
bpy.ops.object.vertex_group_normalize_all(lock_active=False)
bpy.ops.object.mode_set(mode='OBJECT')

# bind and clean up
T.parent = arm
md = T.modifiers.new('Armature', 'ARMATURE'); md.object = arm
for o in list(bpy.data.objects):
  if o not in (arm, T) and o is not top: bpy.data.objects.remove(o, do_unlink=True)
for a in list(bpy.data.actions): bpy.data.actions.remove(a)
bpy.ops.export_scene.gltf(filepath=dst, export_format='GLB', export_animations=False, export_skins=True, export_yup=True,
  export_image_format='AUTO', export_materials='EXPORT', export_extras=False, export_morph=False)
print('RIG', src, '->', dst, 'height', round(th, 3), 'donor scale', round(k, 3), 'groups', len(T.vertex_groups))
