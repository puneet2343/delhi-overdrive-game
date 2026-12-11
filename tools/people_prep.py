"""Prepare a downloaded person model for the game (run inside Blender, no window):
  blender -b -P tools/people_prep.py -- <in.glb> <out.glb> <targetTris> [atlasSize]
- joins every skinned mesh into one, drops see-through eye layers (cornea, tear line, eye occlusion)
- packs every material's colour texture into one atlas (one draw call per person)
- decimates to about targetTris triangles (skin weights kept)
- renames the main bones to Mixamo names (Hips, Spine, LeftArm ...) so the game's retargeting finds them
- writes a GLB with the skeleton but no animations (the game bakes its own walk/idle/run onto it)
"""
import bpy, bmesh, sys, math, re
import numpy as np

argv = sys.argv[sys.argv.index('--') + 1:]
src, dst, target = argv[0], argv[1], int(argv[2])
ATLAS = int(argv[3]) if len(argv) > 3 else 2048

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)

arms = [o for o in bpy.data.objects if o.type == 'ARMATURE']
meshes = [o for o in bpy.data.objects if o.type == 'MESH']
if not arms: raise SystemExit('no armature in ' + src)
arm = max(arms, key=lambda a: len(a.data.bones))
meshes = [m for m in meshes if any(md.type == 'ARMATURE' for md in m.modifiers) or m.parent == arm]
# clothes are sometimes bound to their own copy of the skeleton: point every skinned mesh at the main one
for m in meshes:
  for md in m.modifiers:
    if md.type == 'ARMATURE' and md.object is not arm: md.object = arm
  if m.parent in arms and m.parent is not arm:
    mw = m.matrix_world.copy(); m.parent = arm; m.matrix_world = mw

# --- bone names -> Mixamo names -----------------------------------------------------------------
CC = {  # Character Creator / Reallusion
  'hip': 'Hips', 'waist': 'Spine', 'spine01': 'Spine1', 'spine02': 'Spine2', 'necktwist01': 'Neck', 'head': 'Head',
  'l_clavicle': 'LeftShoulder', 'l_upperarm': 'LeftArm', 'l_forearm': 'LeftForeArm', 'l_hand': 'LeftHand',
  'r_clavicle': 'RightShoulder', 'r_upperarm': 'RightArm', 'r_forearm': 'RightForeArm', 'r_hand': 'RightHand',
  'l_thigh': 'LeftUpLeg', 'l_calf': 'LeftLeg', 'l_foot': 'LeftFoot', 'l_toebase': 'LeftToeBase',
  'r_thigh': 'RightUpLeg', 'r_calf': 'RightLeg', 'r_foot': 'RightFoot', 'r_toebase': 'RightToeBase',
}
FING = {'thumb': 'Thumb', 'index': 'Index', 'mid': 'Middle', 'ring': 'Ring', 'pinky': 'Pinky'}
RIGIFY = {  # Rigify deform bones (DEF-*) — used only if the model has them
  'pelvis': 'Hips', 'spine': 'Spine', 'spine.001': 'Spine1', 'spine.002': 'Spine1', 'spine.003': 'Spine2', 'spine.004': 'Neck', 'spine.006': 'Head',
  'shoulder.l': 'LeftShoulder', 'upper_arm.l': 'LeftArm', 'forearm.l': 'LeftForeArm', 'hand.l': 'LeftHand',
  'shoulder.r': 'RightShoulder', 'upper_arm.r': 'RightArm', 'forearm.r': 'RightForeArm', 'hand.r': 'RightHand',
  'thigh.l': 'LeftUpLeg', 'shin.l': 'LeftLeg', 'foot.l': 'LeftFoot', 'toe.l': 'LeftToeBase',
  'thigh.r': 'RightUpLeg', 'shin.r': 'RightLeg', 'foot.r': 'RightFoot', 'toe.r': 'RightToeBase',
}
def mixamo_name(n):
  k = re.sub(r'_\d+$', '', n)
  k = re.sub(r'^(Default_)?(RL_|CC_Base_)', '', k).replace('_Default', '')
  k = re.sub(r'^mixamorig:?', '', k)
  low = k.lower()
  if low in CC: return CC[low]
  m = re.match(r'([lr])_(thumb|index|mid|ring|pinky)(\d)$', low)
  if m: return ('Left' if m.group(1) == 'l' else 'Right') + 'Hand' + FING[m.group(2)] + m.group(3)
  return None
used = set()
renames = {}
for b in arm.data.bones:
  nn = mixamo_name(b.name)
  if nn and nn not in used: used.add(nn); renames[b.name] = nn
for old_n, nn in renames.items():
  arm.data.bones[old_n].name = nn
  for m in meshes:
    vg = m.vertex_groups.get(old_n)
    if vg: vg.name = nn
# vertex groups that name a bone of another skeleton copy (other prefix / suffix): move them onto arm's bone
def norm_bone(n):
  k = re.sub(r'_\d+$', '', n); k = re.sub(r'^(Default_)', '', k).replace('_Default', '')
  return (mixamo_name(k) or re.sub(r'^(RL_|CC_Base_|mixamorig:?)', '', k)).lower()
by_norm = {}
for b in arm.data.bones: by_norm.setdefault(norm_bone(b.name), b.name)
for m in meshes:
  for vg in list(m.vertex_groups):
    if vg.name in arm.data.bones: continue
    tgt = by_norm.get(norm_bone(vg.name))
    if not tgt: continue
    if tgt in m.vertex_groups:   # merge weights into the existing group
      dst_g = m.vertex_groups[tgt]
      for v in m.data.vertices:
        for g in v.groups:
          if g.group == vg.index: dst_g.add([v.index], g.weight, 'ADD')
      m.vertex_groups.remove(vg)
    else:
      vg.name = tgt
for b in arm.data.bones:   # Mixamo/plain rigs: strip the _NN suffix GLTF export added
  k = re.sub(r'_\d+$', '', b.name)
  if k != b.name and k not in used and re.match(r'^(mixamorig:)?(Hips|Spine\d?|Neck|Head|Left|Right)', k): used.add(k); b.name = k

# --- join meshes, drop see-through eye layers ------------------------------------------------------
DROP = re.compile(r'cornea|tear|occlusion|eye_?shadow|lens|teeth|tongue|tooth', re.I)
bpy.ops.object.select_all(action='DESELECT')
for m in meshes: m.select_set(True)
bpy.context.view_layer.objects.active = meshes[0]
if len(meshes) > 1: bpy.ops.object.join()
ob = bpy.context.view_layer.objects.active
me = ob.data
bm = bmesh.new(); bm.from_mesh(me)
drop_idx = {i for i, s in enumerate(ob.material_slots) if s.material and DROP.search(s.material.name)}
bmesh.ops.delete(bm, geom=[f for f in bm.faces if f.material_index in drop_idx], context='FACES')
bm.to_mesh(me); bm.free()

# --- skin hidden under clothes: faces of a skin material covered by another material within 3 cm --------
from mathutils.bvhtree import BVHTree
SKIN = re.compile(r'skin|body', re.I)
NOT_SKIN_PART = re.compile(r'head|face|hand|nail|eye|brow|lash|hair|beard|teeth|tongue', re.I)
skin_idx = {i for i, sl in enumerate(ob.material_slots) if sl.material and SKIN.search(sl.material.name) and not NOT_SKIN_PART.search(sl.material.name)}
if skin_idx:
  dg = bpy.context.evaluated_depsgraph_get()
  bm = bmesh.new(); bm.from_mesh(me); bm.faces.ensure_lookup_table()
  cloth = bmesh.new(); cloth.from_mesh(me)
  bmesh.ops.delete(cloth, geom=[f for f in cloth.faces if f.material_index in skin_idx], context='FACES')
  tree = BVHTree.FromBMesh(cloth)
  zs = [v.co.z for v in me.vertices] + [v.co.y for v in me.vertices]
  unit = (max(zs) - min(zs)) / 1.75 / 1.15   # local units per metre (models come in m or cm)
  unit = 100.0 if unit > 20 else 1.0
  hidden = []
  for f in bm.faces:
    if f.material_index not in skin_idx: continue
    c = f.calc_center_median(); n = f.normal
    hits = 0
    for o in (c, *[v.co for v in f.verts]):
      h = tree.ray_cast(o + n * 0.0005 * unit, n, 0.03 * unit)
      if h[0] is not None: hits += 1
    if hits == len(f.verts) + 1: hidden.append(f)
  print('hidden skin faces', len(hidden), 'of', sum(1 for f in bm.faces if f.material_index in skin_idx))
  bmesh.ops.delete(bm, geom=hidden, context='FACES')
  bm.to_mesh(me); bm.free(); cloth.free()

# --- colour texture of each material ------------------------------------------------------------
def base_image(mat):
  if not mat or not mat.use_nodes: return None, (0.6, 0.6, 0.6, 1)
  for n in mat.node_tree.nodes:
    if n.type == 'BSDF_PRINCIPLED':
      inp = n.inputs['Base Color']
      col = tuple(inp.default_value)
      def find(sock, depth=0):
        if depth > 6 or not sock.is_linked: return None
        nd = sock.links[0].from_node
        if nd.type == 'TEX_IMAGE' and nd.image: return nd.image
        for s in nd.inputs:
          r = find(s, depth + 1)
          if r: return r
        return None
      return find(inp), col
  return None, (0.6, 0.6, 0.6, 1)
def alpha_mode(mat):
  """True when the source material uses its texture's alpha (hair cards, beard, lashes): the importer links Alpha."""
  if not mat or not mat.use_nodes: return False
  for n in mat.node_tree.nodes:
    if n.type == 'BSDF_PRINCIPLED': return n.inputs['Alpha'].is_linked or n.inputs['Alpha'].default_value < 0.99
  return False

slots = [s.material for s in ob.material_slots]
used_idx = sorted({p.material_index for p in me.polygons})
n = len(used_idx)
grid = max(1, math.ceil(math.sqrt(n)))
cell = ATLAS // grid
atlas = np.ones((ATLAS, ATLAS, 4), np.float32)
cell_of = {}
for k, mi in enumerate(used_idx):
  gx, gy = k % grid, k // grid
  cell_of[mi] = (gx, gy)
  img, col = base_image(slots[mi])
  if img and img.size[0] > 0:
    w, h = img.size
    px = np.array(img.pixels[:], np.float32).reshape(h, w, img.channels)
    if img.channels == 3: px = np.concatenate([px, np.ones((h, w, 1), np.float32)], 2)
    # box-filter down by an integer factor first (no shimmering stripes on shirts), then nearest to the cell
    f = max(1, min(h, w) // cell)
    if f > 1:
      hh, ww = (h // f) * f, (w // f) * f
      px = px[:hh, :ww].reshape(hh // f, f, ww // f, f, 4).mean(axis=(1, 3)); h, w = hh // f, ww // f
    ys = (np.arange(cell) * h / cell).astype(int); xs = (np.arange(cell) * w / cell).astype(int)
    px = px[ys][:, xs]
    if not alpha_mode(slots[mi]): px[:, :, 3] = 1.0   # colour maps often carry an unused alpha channel
    tint = np.array(col[:3], np.float32)
    px[:, :, :3] *= tint if any(c < 0.99 for c in col[:3]) else 1
  else:
    px = np.ones((cell, cell, 4), np.float32); px[:, :, :3] = col[:3]
  atlas[gy * cell:(gy + 1) * cell, gx * cell:(gx + 1) * cell] = px
aimg = bpy.data.images.new('atlas', ATLAS, ATLAS, alpha=True)
aimg.pixels[:] = atlas.ravel()
aimg.file_format = 'PNG'

# --- move every face's UVs into its material's cell ---------------------------------------------
uvl = me.uv_layers.active.data
pad = 1.5 / cell
for p in me.polygons:
  gx, gy = cell_of[p.material_index]
  li = list(p.loop_indices)
  us = np.array([uvl[i].uv[0] for i in li]); vs = np.array([uvl[i].uv[1] for i in li])
  ou, ov = math.floor(us.mean()), math.floor(vs.mean())   # tiled UVs: bring the face back into 0..1
  for i, u, v in zip(li, us - ou, vs - ov):
    u = min(1 - pad, max(pad, u)); v = min(1 - pad, max(pad, v))
    # Blender UV v=0 is the bottom; atlas row 0 is the image bottom in Blender's pixel order
    uvl[i].uv = ((gx + u) / grid, (gy + v) / grid)
for uv in list(me.uv_layers)[1:]: me.uv_layers.remove(uv)

# --- two materials sharing the atlas: solid body, and cut-out hair/beard/lashes --------------------------
cut_idx = {mi for mi in used_idx if alpha_mode(slots[mi])}
def make_mat(name, cut):
  mat = bpy.data.materials.new(name)
  mat.use_nodes = True
  nt = mat.node_tree
  bsdf = next(nd for nd in nt.nodes if nd.type == 'BSDF_PRINCIPLED')
  tex = nt.nodes.new('ShaderNodeTexImage'); tex.image = aimg
  nt.links.new(tex.outputs['Color'], bsdf.inputs['Base Color'])
  if cut: nt.links.new(tex.outputs['Alpha'], bsdf.inputs['Alpha'])
  bsdf.inputs['Roughness'].default_value = 0.78
  bsdf.inputs['Metallic'].default_value = 0.0
  return mat
src_index = [p.material_index for p in me.polygons]
me.materials.clear(); me.materials.append(make_mat('person', False))
if cut_idx: me.materials.append(make_mat('person_cut', True))
for p, mi in zip(me.polygons, src_index): p.material_index = 1 if mi in cut_idx else 0
any_alpha = bool(cut_idx)

# --- decimate ---------------------------------------------------------------------------------------
tris = sum(len(p.vertices) - 2 for p in me.polygons)
if tris > target * 8:   # only a gentle cut here; tools/people_finish.mjs does the real, seam-safe reduction (meshopt)
  md = ob.modifiers.new('dec', 'DECIMATE'); md.ratio = target * 8 / tris; md.use_collapse_triangulate = True
  # keep the armature modifier last
  arm_md = next((m for m in ob.modifiers if m.type == 'ARMATURE'), None)
  bpy.context.view_layer.objects.active = ob
  while ob.modifiers[0].name != 'dec': bpy.ops.object.modifier_move_up(modifier='dec')
  bpy.ops.object.modifier_apply(modifier='dec')
# keep the 4 strongest bone weights per vertex
bpy.ops.object.select_all(action='DESELECT'); ob.select_set(True); bpy.context.view_layer.objects.active = ob
bpy.ops.object.vertex_group_limit_total(limit=4)
bpy.ops.object.vertex_group_clean(group_select_mode='ALL', limit=0.01)

# --- drop animations and everything else -------------------------------------------------------------
for a in list(bpy.data.actions): bpy.data.actions.remove(a)
if arm.animation_data: arm.animation_data_clear()
for o in list(bpy.data.objects):
  if o not in (arm, ob): bpy.data.objects.remove(o, do_unlink=True)
for b in arm.pose.bones: b.matrix_basis.identity()

tris = sum(len(p.vertices) - 2 for p in me.polygons)
import json
json.dump({'grid': grid, 'cells': [{'mat': (slots[mi].name if slots[mi] else ''), 'gx': cell_of[mi][0], 'gy': cell_of[mi][1], 'cut': mi in cut_idx} for mi in used_idx]},
          open(dst + '.cells.json', 'w'), indent=1)
bpy.ops.export_scene.gltf(filepath=dst, export_format='GLB', export_animations=False, export_skins=True,
  export_image_format='WEBP', export_image_quality=86, export_apply=False, export_yup=True, export_texcoords=True,
  export_normals=True, export_materials='EXPORT', export_extras=False, export_morph=False)
print('PREP', src, '->', dst, 'tris', tris, 'cells', n, 'alpha', any_alpha, 'bones', len(arm.data.bones),
      'mapped', sorted(used)[:40])
