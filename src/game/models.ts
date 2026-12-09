/** Realistic vehicle models (CC-BY, Sketchfab; see public/assets/CREDITS.txt), loaded once and
 *  normalised to the game's frame: forward = +x, up = +y, ground at y = 0, centred on x/z. */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { VType } from './vehicles';

interface Variant {
  file: string;
  node?: string;        // object name prefix inside the file (normalised: lower-case, no spaces/underscores)
  wheelsNearby?: boolean;
  length: number;       // target length in metres (used only if the file's own scale is far off)
  flip?: boolean;       // model faces -x after alignment
  skip?: RegExp;        // parts to leave out (e.g. the hardtop of a roadster)
  wheelRe?: RegExp;     // wheel meshes, when their names do not say so
}

const VARIANTS: Record<VType, Variant[]> = {
  car: [
    { file: 'cars', node: 'hatchbackbody', wheelsNearby: true, length: 3.8 },
    { file: 'cars', node: 'compactbody', wheelsNearby: true, length: 3.6 },
    { file: 'cars', node: 'coupebody', wheelsNearby: true, length: 4.2 },
    { file: 'cars', node: 'minivanbody', wheelsNearby: true, length: 4.6 },
    { file: 'service', node: 'taxi', length: 4.5 },
  ],
  police: [{ file: 'dpolice', length: 4.9, wheelRe: /^Object_(29|31|33|35)$/ }],   // Delhi PCR-style car
  sport: [
    { file: 'lambo', length: 4.8, skip: /^roof \d/i },   // open roof: leave the hardtop panels out
    { file: 'bmw', length: 4.7 },
    { file: 'merc', length: 4.6 },
  ],
  bus: [{ file: 'service', node: 'citybus', length: 11 }],
  truck: [{ file: 'truck', length: 6.5 }],
  auto: [{ file: 'auto1', length: 2.6, flip: true }, { file: 'auto2', length: 2.7, flip: true }],
  erick: [{ file: 'auto2', length: 2.7, flip: true }],
  bike: [{ file: 'scooter', length: 1.8 }],
};

export const FLIPS: Record<string, boolean> = {};   // tuned after looking at screenshots
const templates = new Map<VType, THREE.Group[]>();

const norm = (s: string) => s.toLowerCase().replace(/[\s_.\-]/g, '');

/** Files often flag fully opaque materials as transparent, which breaks depth sorting (see-through vehicles). */
function fixOpaque(m: THREE.Mesh) {
  for (const mat of (Array.isArray(m.material) ? m.material : [m.material]) as THREE.MeshStandardMaterial[]) {
    if (mat.transparent && mat.opacity >= 0.99) { mat.transparent = false; mat.depthWrite = true; mat.alphaTest = mat.map ? 0.5 : 0; }
  }
}

function extract(scene: THREE.Object3D, v: Variant): THREE.Group | null {
  scene.updateMatrixWorld(true);
  let root: THREE.Object3D | undefined = scene;
  if (v.node) {
    root = undefined;
    scene.traverse((o) => { if (!root && norm(o.name).startsWith(v.node!)) root = o; });
    if (!root) { console.warn('model node not found', v.file, v.node); return null; }
  }
  const meshes: THREE.Mesh[] = [];
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    if (v.skip && v.skip.test(m.name + ' ' + (m.parent?.name ?? ''))) return;
    fixOpaque(m);
    // skip flat ground/shadow planes that some files ship under the model
    const s = new THREE.Box3().setFromObject(m).getSize(new THREE.Vector3());
    if (s.y < 0.02 * Math.max(s.x, s.z)) return;
    meshes.push(m);
  });
  if (v.wheelsNearby) {
    const box = new THREE.Box3().setFromObject(root).expandByScalar(0.25);
    const c = new THREE.Vector3();
    scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || meshes.includes(m) || !/wheel/i.test(m.name + (m.parent?.name ?? ''))) return;
      new THREE.Box3().setFromObject(m).getCenter(c);
      if (box.containsPoint(c)) meshes.push(m);
    });
  }
  // copy meshes in world space (keeps the file's axis conversion)
  const g = new THREE.Group();
  const pts: THREE.Vector3[] = [];
  const isWheel = (m: THREE.Mesh) => {
    const mats = (Array.isArray(m.material) ? m.material : [m.material]).map((x) => x.name).join(' ');
    const n = m.name + ' ' + (m.parent?.name ?? '') + ' ' + mats;
    if (v.wheelRe) return v.wheelRe.test(m.name);
    return /wheel|tire|tyre|rim\d*mtl|wh(rear|front)/i.test(n) && !/steer/i.test(n);
  };
  for (const m of meshes) {
    const geo = m.geometry.clone();
    geo.applyMatrix4(m.matrixWorld);
    const mesh = new THREE.Mesh(geo, m.material);
    if (isWheel(m)) mesh.userData.wheel = true;
    mesh.castShadow = true; mesh.receiveShadow = false;
    g.add(mesh);
    const pos = geo.attributes.position;
    const step = Math.max(1, Math.floor(pos.count / 400));
    for (let i = 0; i < pos.count; i += step) pts.push(new THREE.Vector3().fromBufferAttribute(pos, i));
  }
  if (!pts.length) return null;
  // principal axis in the ground plane -> align the long axis with +x
  let mx = 0, mz = 0;
  for (const p of pts) { mx += p.x; mz += p.z; }
  mx /= pts.length; mz /= pts.length;
  let sxx = 0, szz = 0, sxz = 0;
  for (const p of pts) { const dx = p.x - mx, dz = p.z - mz; sxx += dx * dx; szz += dz * dz; sxz += dx * dz; }
  const ang = 0.5 * Math.atan2(2 * sxz, sxx - szz);
  const rot = new THREE.Matrix4().makeRotationY(ang);
  for (const c of g.children) (c as THREE.Mesh).geometry.applyMatrix4(rot);
  // size, centre, ground
  const bb = new THREE.Box3().setFromObject(g);
  const size = bb.getSize(new THREE.Vector3());
  const len = size.x;
  let s = 1;
  if (len < v.length * 0.6 || len > v.length * 1.6) s = v.length / len;
  const ctr = bb.getCenter(new THREE.Vector3());
  const fix = new THREE.Matrix4().makeScale(s, s, s).multiply(new THREE.Matrix4().makeTranslation(-ctr.x, -bb.min.y, -ctr.z));
  for (const c of g.children) (c as THREE.Mesh).geometry.applyMatrix4(fix);
  for (const c of g.children) { const geo = (c as THREE.Mesh).geometry; geo.computeBoundingBox(); geo.computeBoundingSphere(); }
  g.userData.height = size.y * s;
  g.userData.length = len * s;
  g.userData.key = `${v.file}:${v.node ?? ''}`;
  // wheels: every wheel part (tyre, rim, badge...) is cut per corner of the car and hung on one pivot per corner,
  // so the whole wheel rolls and the front ones steer
  const parts = g.children.filter((c) => c.userData.wheel) as THREE.Mesh[];
  for (const w of parts) g.remove(w);
  const out = mergeByMaterial(g);
  const corners = new Map<string, THREE.Mesh[]>();
  for (const w of parts) {
    const geo = w.geometry.index ? w.geometry.toNonIndexed() : w.geometry;
    const pos = geo.attributes.position;
    const byCorner = new Map<string, number[]>();
    for (let t = 0; t < pos.count; t += 3) {
      const cx = (pos.getX(t) + pos.getX(t + 1) + pos.getX(t + 2)) / 3, cz = (pos.getZ(t) + pos.getZ(t + 1) + pos.getZ(t + 2)) / 3;
      const k = (cx > 0 ? 'f' : 'r') + (cz > 0 ? 'R' : 'L');
      let a = byCorner.get(k); if (!a) byCorner.set(k, a = []); a.push(t);
    }
    for (const [k, tris] of byCorner) {
      const part = new THREE.BufferGeometry();
      for (const name of Object.keys(geo.attributes)) {
        const src = geo.attributes[name] as THREE.BufferAttribute, n = src.itemSize;
        const arr = new Float32Array(tris.length * 3 * n);
        let o = 0;
        for (const t of tris) for (let j = 0; j < 3; j++) for (let c = 0; c < n; c++) arr[o++] = src.getComponent(t + j, c);
        part.setAttribute(name, new THREE.BufferAttribute(arr, n));
      }
      let list = corners.get(k); if (!list) corners.set(k, list = []);
      list.push(new THREE.Mesh(part, w.material));
    }
  }
  if (corners.size !== 4) {   // unexpected layout: keep the wheels as they were (static)
    for (const w of parts) { w.userData = {}; out.add(w); }
    return out;
  }
  for (const list of corners.values()) {
    const bb = new THREE.Box3();
    for (const m of list) { m.geometry.computeBoundingBox(); bb.union(m.geometry.boundingBox!); }
    const c = bb.getCenter(new THREE.Vector3());
    const tmp = new THREE.Group();
    for (const m of list) { m.geometry.translate(-c.x, -c.y, -c.z); tmp.add(m); }
    const pivot = mergeByMaterial(tmp);
    pivot.position.copy(c);
    pivot.rotation.order = 'YZX';   // steer (y) after roll (z)
    pivot.userData = { wheel: true, front: c.x > 0, r: Math.max(0.15, (bb.max.y - bb.min.y) / 2) };
    pivot.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
    out.add(pivot);
  }
  return out;
}

/** One mesh per material: far fewer draw calls per vehicle. */
function mergeByMaterial(g: THREE.Group): THREE.Group {
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  for (const c of g.children) {
    const m = c as THREE.Mesh;
    const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.Material;
    if (!byMat.has(mat)) byMat.set(mat, []);
    byMat.get(mat)!.push(m.geometry);
  }
  const out = new THREE.Group();
  out.userData = g.userData;
  for (const [mat, geos] of byMat) {
    let merged: THREE.BufferGeometry | null = null;
    if (geos.length > 1) {
      const names = Object.keys(geos[0].attributes).filter((n) => geos.every((x) => x.attributes[n]));
      const prepared = geos.map((x) => {
        let y = x.index ? x.toNonIndexed() : x.clone();
        for (const n of Object.keys(y.attributes)) if (!names.includes(n)) y.deleteAttribute(n);
        y.morphAttributes = {};
        return y;
      });
      try { merged = mergeGeometries(prepared, false); } catch { merged = null; }
    }
    const list = merged ? [merged] : geos;
    for (const geo of list) {
      geo.computeBoundingSphere();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.castShadow = true;
      out.add(mesh);
    }
  }
  return out;
}

export async function loadVehicleModels(base: string) {
  const loader = new GLTFLoader();
  const files = new Set<string>();
  Object.values(VARIANTS).forEach((vs) => vs.forEach((v) => files.add(v.file)));
  const scenes = new Map<string, THREE.Object3D>();
  await Promise.all([...files].map(async (f) => {
    try { scenes.set(f, (await loader.loadAsync(`${base}/assets/models/${f}.glb`)).scene); }
    catch (e) { console.warn('model failed', f, e); }
  }));
  for (const [type, vs] of Object.entries(VARIANTS) as [VType, Variant[]][]) {
    const list: THREE.Group[] = [];
    for (const v of vs) {
      const sc = scenes.get(v.file);
      const g = sc && extract(sc, v);
      if (!g) continue;
      if (v.flip || FLIPS[g.userData.key]) g.rotation.y = Math.PI;
      const holder = new THREE.Group();
      holder.add(g);
      holder.userData = { ...g.userData };
      list.push(holder);
    }
    if (list.length) templates.set(type, list);
  }
  // lighter window tint, so the people driving can be seen through the glass (like GTA)
  const seen = new Set<THREE.Material>();
  for (const list of templates.values()) for (const t of list) t.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    for (const mat of (Array.isArray(m.material) ? m.material : [m.material]) as THREE.MeshStandardMaterial[]) {
      if (seen.has(mat) || !mat.transparent || !/glass|_gla/i.test(mat.name)) continue;
      seen.add(mat);
      mat.opacity = Math.min(mat.opacity, 0.4);
      mat.depthWrite = false;
      mat.roughness = Math.min(mat.roughness, 0.1); mat.metalness = Math.max(mat.metalness, 0.3);   // still shiny
    }
  });
}

/** A new instance of a realistic model for this vehicle type (shares geometry/materials), or null. */
let forced: number | null = null;
/** The next vehicleModel() call uses this variant (e.g. the Lamborghini parked at the start). */
export function forceVariant(i: number | null) { forced = i; }
export function vehicleModel(type: VType): THREE.Group | null {
  const list = templates.get(type);
  if (!list) return null;
  const t = list[forced !== null ? Math.min(forced, list.length - 1) : Math.floor(Math.random() * list.length)];
  forced = null;
  const c = t.clone(true);
  c.userData = { ...t.userData };
  return c;
}

/* ------------------------------------------------------------------ people */
import { clone as skClone } from 'three/examples/jsm/utils/SkeletonUtils.js';

type Family = 'rp' | 'mx' | 'hik';
export const TURN: Record<Family, number> = { rp: Math.PI / 2, mx: Math.PI / 2, hik: Math.PI / 2 };
type ClipName = 'walk' | 'idle' | 'run' | 'death';
interface HumanTemplate { scene: THREE.Object3D; family: Family; name: string; clips: Partial<Record<ClipName, THREE.AnimationClip>> }
const humanTemplates: HumanTemplate[] = [];
const clips: Partial<Record<'rpWalk' | 'rpIdle', THREE.AnimationClip>> = {};
let mocap: { scene: THREE.Object3D; clips: Map<string, THREE.AnimationClip> } | null = null;

/** Bone name without file-specific prefixes/suffixes, so clips can move between models of a family. */
const boneKey = (n: string) => n.replace(/_\d+$/, '').replace(/^rp_[a-z]+_[a-z]+_\d+_[a-z]+_/i, '').replace(/^mixamorig:?/i, '').toLowerCase();
/** One name per body part for every rig we use (RenderPeople, HumanIK, Mixamo). */
const RP2C: Record<string, string> = {
  hip: 'hips', spine_01: 'spine', spine_02: 'spine1', spine_03: 'spine2',
  shoulder_l: 'leftshoulder', upperarm_l: 'leftarm', lowerarm_l: 'leftforearm', hand_l: 'lefthand',
  shoulder_r: 'rightshoulder', upperarm_r: 'rightarm', lowerarm_r: 'rightforearm', hand_r: 'righthand',
  upperleg_l: 'leftupleg', lowerleg_l: 'leftleg', foot_l: 'leftfoot', ball_l: 'lefttoebase',
  upperleg_r: 'rightupleg', lowerleg_r: 'rightleg', foot_r: 'rightfoot', ball_r: 'righttoebase',
};
const canon = (n: string) => {
  const k = n.replace(/_\d+$/, '').replace(/^rp_[a-z]+_[a-z]+_\d+_[a-z]+_/i, '').replace(/^mixamorig:?/i, '').replace(/^character\d*_/i, '').toLowerCase();
  if (RP2C[k]) return RP2C[k];
  const k2 = k.replace(/_\d+$/, '');
  return RP2C[k2] ?? k2;
};
const hikKey = canon;

export async function loadHumanModels(base: string) {
  const loader = new GLTFLoader();
  const files: [string, Family | null][] = [['mafia', 'hik'], ['rp_eric', 'rp'], ['rp_carla', 'rp'], ['rp_claudia', 'rp'], ['rp_nathan', 'rp'], ['rp_sophia', 'rp'], ['anim_bearded', null]];
  await Promise.all(files.map(async ([f, fam]) => {
    try {
      const g = await loader.loadAsync(`${base}/assets/models/${f}.glb`);
      if (f === 'rp_nathan') clips.rpWalk = g.animations[0];
      if (f === 'rp_sophia') clips.rpIdle = g.animations[0];
      if (f === 'anim_bearded') { mocap = { scene: g.scene, clips: new Map(g.animations.map((a) => [a.name, a])) }; return; }
      if (fam) humanTemplates.push({ scene: g.scene, family: fam, name: f, clips: {} });
    } catch (e) { console.warn('human model failed', f, e); }
  }));
  const eric = humanTemplates.find((t) => t.name === 'rp_eric');
  for (const t of humanTemplates) {
    try {
      t.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) fixOpaque(o as THREE.Mesh); });
      if (t.family === 'rp') {
        if (clips.rpWalk) t.clips.walk = retarget(clips.rpWalk, t.scene);
        if (clips.rpIdle) t.clips.idle = retarget(clips.rpIdle, t.scene);
      }
      if (mocap) {   // motion-capture pack (Mixamo rig): run + death for everyone, full set for the player
        const want: ClipName[] = t.family === 'hik' ? ['walk', 'idle', 'run', 'death'] : ['run', 'death'];
        for (const c of want) { const clip = mocap.clips.get(c); if (clip) t.clips[c] = bakeRetarget(mocap.scene, clip, t.scene, c === 'death'); }
      } else if (t.family === 'hik' && eric) {
        if (clips.rpWalk) t.clips.walk = bakeRetarget(eric.scene, retarget(clips.rpWalk, eric.scene), eric.scene === t.scene ? t.scene : t.scene);
      }
      if (t.family === 'hik') TURN.hik = facingTurn(t.scene);
    } catch (e) { console.warn('retarget failed', t.name, e); }
  }
}

/* --- direction-matching retarget between different skeletons --- */
const RIG: [string, string | null][] = [
  ['hips', null],
  ['spine', 'spine1'], ['spine1', 'spine2'],
  ['leftshoulder', 'leftarm'], ['leftarm', 'leftforearm'], ['leftforearm', 'lefthand'],
  ['rightshoulder', 'rightarm'], ['rightarm', 'rightforearm'], ['rightforearm', 'righthand'],
  ['leftupleg', 'leftleg'], ['leftleg', 'leftfoot'], ['leftfoot', 'lefttoebase'],
  ['rightupleg', 'rightleg'], ['rightleg', 'rightfoot'], ['rightfoot', 'righttoebase'],
];
function boneMap(root: THREE.Object3D, key: (n: string) => string) {
  const m = new Map<string, THREE.Object3D>();
  root.traverse((o) => { if ((o as THREE.Bone).isBone && !m.has(key(o.name))) m.set(key(o.name), o); });
  return m;
}
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion();
const dirOf = (a: THREE.Object3D, b: THREE.Object3D, out: THREE.Vector3) => out.copy(b.getWorldPosition(_v2)).sub(a.getWorldPosition(_v1)).normalize();
function lateral(m: Map<string, THREE.Object3D>, l: string, r: string) {
  const a = m.get(l)!.getWorldPosition(new THREE.Vector3()), b = m.get(r)!.getWorldPosition(new THREE.Vector3());
  const v = a.sub(b); v.y = 0; return v.normalize();
}
/** Yaw that turns this model's facing to +x (game forward). */
function facingTurn(scene: THREE.Object3D) {
  const c = skClone(scene); c.updateMatrixWorld(true);
  const f = lateral(boneMap(c, canon), 'leftupleg', 'rightupleg').cross(new THREE.Vector3(0, 1, 0));
  return Math.atan2(f.z, f.x);
}
/** Bake `clip` (which drives srcScene's own bones) onto tgtScene's skeleton. keepHips: also copy hip height (falls). */
function bakeRetarget(srcScene: THREE.Object3D, clip: THREE.AnimationClip, tgtScene: THREE.Object3D, keepHips = false): THREE.AnimationClip {
  const src = skClone(srcScene), tgt = skClone(tgtScene);
  src.updateMatrixWorld(true); tgt.updateMatrixWorld(true);
  const S = boneMap(src, canon), T = boneMap(tgt, canon);
  const rig = RIG.filter(([a, ac]) => S.has(a) && T.has(a) && (!ac || (S.has(ac) && T.has(ac))));
  const R = new THREE.Quaternion().setFromUnitVectors(lateral(S, 'leftupleg', 'rightupleg'), lateral(T, 'leftupleg', 'rightupleg'));
  const Ri = R.clone().invert();
  const sHip = S.get('hips')!, tHip = T.get('hips')!;
  const sHip0 = sHip.getWorldQuaternion(new THREE.Quaternion()).invert();
  const tHip0 = tHip.getWorldQuaternion(new THREE.Quaternion());
  // hip height: source rest height -> target rest height
  const sY0 = sHip.getWorldPosition(new THREE.Vector3()).y, tY0 = tHip.getWorldPosition(new THREE.Vector3()).y;
  const sFeet = Math.min(S.get('leftfoot')!.getWorldPosition(new THREE.Vector3()).y, S.get('rightfoot')!.getWorldPosition(new THREE.Vector3()).y);
  const tFeet = Math.min(T.get('leftfoot')!.getWorldPosition(new THREE.Vector3()).y, T.get('rightfoot')!.getWorldPosition(new THREE.Vector3()).y);
  const hipScale = (tY0 - tFeet) / Math.max(1e-6, sY0 - sFeet);
  const tHipPos0 = tHip.position.clone();
  const rest = rig.map(([b]) => T.get(b)!.quaternion.clone());
  const mixer = new THREE.AnimationMixer(src);
  const own = clip.tracks.some((t) => src.getObjectByName(t.name.slice(0, t.name.lastIndexOf('.'))));
  mixer.clipAction(own ? clip : retarget(clip, src, true)).play();
  const fps = 30, n = Math.max(2, Math.round(clip.duration * fps) + 1);
  const times: number[] = [], vals = rig.map(() => [] as number[]), hipVals: number[] = [];
  const dS = new THREE.Vector3(), dT = new THREE.Vector3(), pq = new THREE.Quaternion();
  const tParentInv = new THREE.Matrix4();
  for (let i = 0; i < n; i++) {
    const t = Math.min(clip.duration, i / fps);
    mixer.setTime(t); src.updateMatrixWorld(true);
    rig.forEach(([b], k) => T.get(b)!.quaternion.copy(rest[k]));
    tHip.position.copy(tHipPos0);
    if (keepHips) {   // lower the hips the way the source does (for falling down)
      const dy = (sHip.getWorldPosition(_v1).y - sY0) * hipScale;
      tgt.updateMatrixWorld(true);
      const w = tHip.getWorldPosition(new THREE.Vector3()); w.y += dy;
      tParentInv.copy(tHip.parent!.matrixWorld).invert();
      tHip.position.copy(w.applyMatrix4(tParentInv));
      hipVals.push(tHip.position.x, tHip.position.y, tHip.position.z);
    }
    tgt.updateMatrixWorld(true);
    rig.forEach(([b, bc], k) => {
      const tb = T.get(b)!;
      tb.parent!.getWorldQuaternion(pq);
      let world: THREE.Quaternion;
      if (!bc) {
        S.get(b)!.getWorldQuaternion(_q1).multiply(sHip0);
        _q1.premultiply(R).multiply(Ri);
        world = _q1.multiply(tHip0);
      } else {
        dirOf(S.get(b)!, S.get(bc)!, dS).applyQuaternion(R);
        dirOf(tb, T.get(bc)!, dT);
        world = _q2.setFromUnitVectors(dT, dS).multiply(tb.getWorldQuaternion(_q1));
      }
      tb.quaternion.copy(pq.invert().multiply(world));
      tb.updateMatrixWorld(true);
      vals[k].push(tb.quaternion.x, tb.quaternion.y, tb.quaternion.z, tb.quaternion.w);
    });
    times.push(t);
  }
  let dur = clip.duration;
  if (keepHips) {   // a death clip may loop back to standing: end it where the body has come to rest on the ground
    const ys = hipVals.filter((_, i) => i % 3 === 1);
    let lo = 0; ys.forEach((y, i) => { if (y < ys[lo]) lo = i; });
    const tol = (Math.max(...ys) - ys[lo]) * 0.08;
    let end = lo; while (end + 1 < ys.length && ys[end + 1] < ys[lo] + tol) end++;
    end = Math.min(end, lo + 30);
    times.length = end + 1; dur = times[end];
    hipVals.length = (end + 1) * 3;
    vals.forEach((v) => { v.length = (end + 1) * 4; });
  }
  const tracks: THREE.KeyframeTrack[] = rig.map(([b], k) => new THREE.QuaternionKeyframeTrack(`${T.get(b)!.name}.quaternion`, times, vals[k]));
  if (keepHips) tracks.push(new THREE.VectorKeyframeTrack(`${tHip.name}.position`, times, hipVals));
  return new THREE.AnimationClip(clip.name + '_rt', dur, tracks);
}

/** Re-point a clip's tracks at this model's bones; keep rotations, and only the vertical part of hip motion. */
function retarget(clip: THREE.AnimationClip, model: THREE.Object3D, anyHips = false): THREE.AnimationClip {
  const bones = new Map<string, string>();
  model.traverse((o) => { if ((o as THREE.Bone).isBone) bones.set(boneKey(o.name), o.name); });
  const tracks: THREE.KeyframeTrack[] = [];
  for (const t of clip.tracks) {
    const dot = t.name.lastIndexOf('.');
    const bone = t.name.slice(0, dot), prop = t.name.slice(dot + 1);
    const target = bones.get(boneKey(bone));
    if (!target || prop === 'scale') continue;
    const key = boneKey(bone);
    if (prop === 'position') {
      if (key !== 'hip' && !(anyHips && key === 'hips')) continue;   // RenderPeople only: Mixamo files differ in units
      const v = (t.values as Float32Array).slice();
      const x0 = v[0], z0 = v[2];
      for (let i = 0; i < v.length; i += 3) { v[i] = x0; v[i + 2] = z0; }   // strip root motion
      tracks.push(new THREE.VectorKeyframeTrack(`${target}.position`, Array.from(t.times), Array.from(v)));
      continue;
    }
    const c = t.clone(); c.name = `${target}.${prop}`; tracks.push(c);
  }
  return new THREE.AnimationClip(clip.name, clip.duration, tracks);
}

export interface RealHuman {
  root: THREE.Group; mixer: THREE.AnimationMixer | null;
  walk: THREE.AnimationAction | null; idle: THREE.AnimationAction | null; run: THREE.AnimationAction | null; death: THREE.AnimationAction | null;
  walkSpeed: number; runSpeed: number;
  /** template file it was made from (to build the same person again, e.g. in a driver's seat) */
  name: string;
}

/** A realistic, animated person (forward = +x, feet at y = 0), or null if none loaded. */
export function humanModel(player = false, name?: string): RealHuman | null {
  if (!humanTemplates.length) return null;
  const named = name ? humanTemplates.filter((t) => t.name === name) : [];
  const pool = named.length ? named : player ? humanTemplates.filter((t) => t.family === 'hik' && t.clips.walk).concat(humanTemplates.filter((t) => t.name === 'rp_eric')).slice(0, 1)
    : humanTemplates.filter((t) => t.family === 'rp');
  const t = (pool.length ? pool : humanTemplates)[Math.floor(Math.random() * (pool.length || humanTemplates.length))];
  const inner = skClone(t.scene) as THREE.Object3D;
  inner.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (m.isMesh) { m.castShadow = player; m.frustumCulled = false; }
  });
  inner.updateMatrixWorld(true);
  const bb = new THREE.Box3().setFromObject(inner, true);
  const size = bb.getSize(new THREE.Vector3());
  const h = player ? 1.8 : 1.58 + Math.random() * 0.24;
  const s = size.y > 0.01 ? h / size.y : 1;
  inner.scale.multiplyScalar(s);
  inner.position.set(0, -bb.min.y * s, 0);
  const root = new THREE.Group();
  const turn = new THREE.Group();
  turn.rotation.y = TURN[t.family];   // the game uses +x as forward
  turn.add(inner);
  root.add(turn);
  const mixer = new THREE.AnimationMixer(inner);
  const act = (c?: THREE.AnimationClip) => (c ? mixer.clipAction(c) : null);
  const walk = act(t.clips.walk), idle = act(t.clips.idle), run = act(t.clips.run), death = act(t.clips.death);
  for (const a of [walk, idle, run]) if (a) { a.play(); a.time = Math.random() * a.getClip().duration; a.setEffectiveWeight(0); }
  if (death) { death.setLoop(THREE.LoopOnce, 1); death.clampWhenFinished = true; }
  const mocapWalk = t.family === 'hik' && !!mocap;
  return { root, mixer, walk, idle, run, death, walkSpeed: mocapWalk ? 1.45 : 1.35, runSpeed: 4.6, name: t.name };
}

/* --- aiming pose: arms point the gun along the aim direction (applied after the animation) --- */
export interface ArmRig {
  ua: THREE.Object3D; fa: THREE.Object3D; hand: THREE.Object3D; lua?: THREE.Object3D; lfa?: THREE.Object3D; lhand?: THREE.Object3D;
  spine?: THREE.Object3D; spine2?: THREE.Object3D; neck?: THREE.Object3D; head?: THREE.Object3D;
  /** finger chains per hand: [joint1, joint2, joint3] for thumb, index, middle, ring, pinky */
  fingers: { r: THREE.Object3D[][]; l: THREE.Object3D[][] };
  rest: Map<THREE.Object3D, THREE.Quaternion>;
}
export function findArms(root: THREE.Object3D): ArmRig | null {
  const m = new Map<string, THREE.Object3D>();
  root.traverse((o) => {
    if (!(o as THREE.Bone).isBone) return;
    const k = canon(o.name).replace(/^(upperarm|lowerarm|hand)_([lr])$/, (_, a, s) => (s === 'r' ? 'right' : 'left') + ({ upperarm: 'arm', lowerarm: 'forearm', hand: 'hand' } as Record<string, string>)[a]);
    if (!m.has(k)) m.set(k, o);
  });
  const ua = m.get('rightarm'), fa = m.get('rightforearm'), hand = m.get('righthand');
  if (!ua || !fa || !hand) return null;
  const chains = (side: string) => ['thumb', 'index', 'middle', 'ring', 'pinky'].map((f) => [1, 2, 3].map((j) => m.get(`${side}hand${f}${j}`)).filter((b): b is THREE.Object3D => !!b)).filter((c) => c.length >= 2);
  const fingers = { r: chains('right'), l: chains('left') };
  const rest = new Map<THREE.Object3D, THREE.Quaternion>();
  const neck = m.get('neck'), head = m.get('head');
  for (const b of [neck, head, m.get('spine2'), hand, m.get('lefthand'), ...fingers.r.flat(), ...fingers.l.flat()]) if (b) rest.set(b, b.quaternion.clone());
  return { ua, fa, hand, lua: m.get('leftarm'), lfa: m.get('leftforearm'), lhand: m.get('lefthand'), spine: m.get('spine1'), spine2: m.get('spine2'), neck, head, fingers, rest };
}
/** Bones the animation does not drive go back to rest every frame (so pose tweaks never pile up). */
export function resetRig(rig: ArmRig) { for (const [b, q] of rig.rest) b.quaternion.copy(q); }

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _w = new THREE.Vector3(), _pq = new THREE.Quaternion(), _wq = new THREE.Quaternion(), _rq = new THREE.Quaternion();
function pointBone(bone: THREE.Object3D, child: THREE.Object3D, want: THREE.Vector3, k: number) {
  bone.getWorldPosition(_a); child.getWorldPosition(_b);
  _w.copy(_b).sub(_a).normalize();
  _rq.setFromUnitVectors(_w, want);
  if (k < 1) _rq.slerp(new THREE.Quaternion(), 1 - k);
  worldRotate(bone, _rq);
}
/** Apply a world-space rotation to a bone. */
function worldRotate(bone: THREE.Object3D, q: THREE.Quaternion) {
  bone.getWorldQuaternion(_wq).premultiply(q);
  bone.parent!.getWorldQuaternion(_pq).invert();
  bone.quaternion.copy(_pq.multiply(_wq));
  bone.updateMatrixWorld(true);
}
const _ax = new THREE.Vector3(), _q3 = new THREE.Quaternion();
/** Two-bone IK: put the hand at `target`, elbow bending towards `pole`. */
export function armIK(ua: THREE.Object3D, fa: THREE.Object3D, hand: THREE.Object3D, target: THREE.Vector3, pole: THREE.Vector3, k: number) {
  if (k <= 0.01) return;
  const S = ua.getWorldPosition(new THREE.Vector3()), E0 = fa.getWorldPosition(new THREE.Vector3()), H0 = hand.getWorldPosition(new THREE.Vector3());
  const a = S.distanceTo(E0), b = E0.distanceTo(H0);
  const toT = target.clone().sub(S); let c = toT.length();
  c = Math.min(c, (a + b) * 0.999); toT.normalize();
  const cosA = THREE.MathUtils.clamp((a * a + c * c - b * b) / (2 * a * c), -1, 1), sinA = Math.sqrt(1 - cosA * cosA);
  const po = pole.clone().addScaledVector(toT, -pole.dot(toT)).normalize();
  const elbow = S.clone().addScaledVector(toT, cosA * a).addScaledVector(po, sinA * a);
  const hpos = S.clone().addScaledVector(toT, c);
  pointBone(ua, fa, elbow.clone().sub(S).normalize(), k);
  const E = fa.getWorldPosition(new THREE.Vector3());
  pointBone(fa, hand, hpos.sub(E).normalize(), k);
}
/** Roll the forearm about its own axis so the palm faces `palmWant` (wrist twist), then bend the wrist so
    the hand lines up with `handDir`. Palm normal comes from the finger bases. */
export function orientHand(fa: THREE.Object3D, hand: THREE.Object3D, chains: THREE.Object3D[][], palmWant: THREE.Vector3, handDir: THREE.Vector3, k: number, side: 1 | -1) {
  if (k <= 0.01 || chains.length < 4) return;
  const palm = () => {
    const h = hand.getWorldPosition(new THREE.Vector3());
    const idx = chains[1][0].getWorldPosition(new THREE.Vector3()), pky = chains[chains.length - 1][0].getWorldPosition(new THREE.Vector3());
    const mid = chains[2][0].getWorldPosition(new THREE.Vector3());
    const dir = mid.sub(h).normalize(), lat = idx.sub(pky).normalize();
    return { n: new THREE.Vector3().crossVectors(dir, lat).multiplyScalar(side).normalize(), dir };
  };
  // 1) wrist bend: point the hand (wrist -> middle knuckle) along handDir
  const p0 = palm();
  _q3.setFromUnitVectors(p0.dir, handDir.clone().normalize());
  if (k < 1) _q3.slerp(new THREE.Quaternion(), 1 - k);
  worldRotate(hand, _q3);
  // 2) twist about the hand direction so the palm faces palmWant
  const p1 = palm();
  _ax.copy(p1.dir);
  const a = p1.n.clone().addScaledVector(_ax, -p1.n.dot(_ax)).normalize();
  const b = palmWant.clone().addScaledVector(_ax, -palmWant.dot(_ax)).normalize();
  let ang = Math.acos(THREE.MathUtils.clamp(a.dot(b), -1, 1));
  if (new THREE.Vector3().crossVectors(a, b).dot(_ax) < 0) ang = -ang;
  _q3.setFromAxisAngle(_ax, ang * k);
  worldRotate(hand, _q3);
}
/** Curl the fingers around a grip: each joint bends about the knuckle line, towards the grip axis point. */
export function curlFingers(hand: THREE.Object3D, chains: THREE.Object3D[][], grip: THREE.Vector3, amount: number) {
  if (amount <= 0.01 || chains.length < 4) return;
  const idx = chains[1][0].getWorldPosition(new THREE.Vector3()), pky = chains[chains.length - 1][0].getWorldPosition(new THREE.Vector3());
  const lat = idx.sub(pky).normalize();
  chains.forEach((chain, ci) => {
    const thumb = ci === 0;
    const angs = thumb ? [0.35, 0.45, 0.4] : [1.15, 1.25, 0.8];
    chain.forEach((bone, j) => {
      const tip = chain[chain.length - 1];
      const axis = thumb ? new THREE.Vector3().crossVectors(lat, tip.getWorldPosition(new THREE.Vector3()).sub(bone.getWorldPosition(new THREE.Vector3()))).normalize() : lat;
      if (axis.lengthSq() < 1e-6) return;
      // try both ways, keep the one that brings the fingertip nearer the grip
      const a = angs[j] * amount;
      const before = bone.quaternion.clone();
      worldRotate(bone, _q3.setFromAxisAngle(axis, a));
      const dPlus = (chain[chain.length - 1].children[0] ?? chain[chain.length - 1]).getWorldPosition(new THREE.Vector3()).distanceTo(grip);
      bone.quaternion.copy(before); bone.updateMatrixWorld(true);
      worldRotate(bone, _q3.setFromAxisAngle(axis, -a));
      const dMinus = (chain[chain.length - 1].children[0] ?? chain[chain.length - 1]).getWorldPosition(new THREE.Vector3()).distanceTo(grip);
      if (dPlus < dMinus) { bone.quaternion.copy(before); bone.updateMatrixWorld(true); worldRotate(bone, _q3.setFromAxisAngle(axis, a)); }
    });
  });
}
/** Turn the chest and head to look along the aim (pitch: + = down). */
export function aimTorso(rig: ArmRig, right: THREE.Vector3, pitch: number, twist: number, k: number) {
  if (k <= 0.01) return;
  const up = new THREE.Vector3(0, 1, 0);
  const share = [[rig.spine, 0.3], [rig.spine2, 0.35], [rig.neck, 0.15], [rig.head, 0.2]] as const;
  for (const [b, f] of share) if (b) {
    worldRotate(b, _q3.setFromAxisAngle(up, -twist * f * k));
    worldRotate(b, _q3.setFromAxisAngle(right, -pitch * f * k));
  }
}

/** k = 0..1 blend from the animation to the aim pose. */
export function aimArms(rig: ArmRig, dir: THREE.Vector3, twoHand: boolean, gunLen: number, k: number) {
  if (k <= 0.01) return;
  const d = dir.clone().normalize();
  const down = new THREE.Vector3(0, -1, 0);
  pointBone(rig.ua, rig.fa, d.clone().lerp(down, 0.25).normalize(), k);
  pointBone(rig.fa, rig.hand, d, k);
  if (twoHand && rig.lua && rig.lfa && rig.lhand) {
    const grip = rig.hand.getWorldPosition(new THREE.Vector3()).addScaledVector(d, gunLen * 0.45);
    const sh = rig.lua.getWorldPosition(new THREE.Vector3());
    const to = grip.sub(sh).normalize();
    pointBone(rig.lua, rig.lfa, to.clone().lerp(down, 0.3).normalize(), k);
    pointBone(rig.lfa, rig.lhand, to, k);
  }
}


/* --- seated drivers: a person posed once (no animation running) to sit at the wheel or on a scooter --- */
export type SeatKind = 'car' | 'bike' | 'auto';
export function seatedHuman(kind: SeatKind, hipY: number, player = false, name?: string): THREE.Object3D | null {
  const hm = humanModel(player, name);
  if (!hm) return null;
  const root = hm.root;
  if (hm.idle) { hm.idle.setEffectiveWeight(1); hm.mixer?.update(0); }
  root.updateMatrixWorld(true);
  const m = new Map<string, THREE.Object3D>();
  root.traverse((o) => {
    if (!(o as THREE.Bone).isBone) return;
    const k = canon(o.name).replace(/^(upperarm|lowerarm|hand)_([lr])$/, (_, a, s) => (s === 'r' ? 'right' : 'left') + ({ upperarm: 'arm', lowerarm: 'forearm', hand: 'hand' } as Record<string, string>)[a]);
    if (!m.has(k)) m.set(k, o);
  });
  const B = (n: string) => m.get(n);
  const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).normalize();
  const point = (a: string, b: string, d: THREE.Vector3) => { const x = B(a), y = B(b); if (x && y) pointBone(x, y, d, 1); };
  // +x forward, +y up, +z the person's right
  const bike = kind === 'bike';
  point('spine', 'spine1', V(bike ? 0.35 : -0.12, 1, 0));
  for (const [side, sz] of [['left', -1], ['right', 1]] as const) {
    point(`${side}upleg`, `${side}leg`, bike ? V(0.75, -0.35, sz * 0.22) : V(1, 0.16, sz * 0.08));
    point(`${side}leg`, `${side}foot`, bike ? V(0.05, -1, sz * 0.05) : V(0.8, -0.62, 0));   // feet forward on the pedals, above the floor
    point(`${side}foot`, `${side}toebase`, V(1, -0.15, 0));
    point(`${side}arm`, `${side}forearm`, bike ? V(0.75, -0.45, sz * 0.28) : V(0.55, -0.6, sz * 0.1));
    point(`${side}forearm`, `${side}hand`, bike ? V(1, -0.2, sz * 0.05) : V(1, 0.18, -sz * 0.18));
  }
  root.updateMatrixWorld(true);
  const hips = B('hips');
  const hp = hips ? hips.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(0, 0.9, 0);
  const holder = new THREE.Group();
  root.position.set(-hp.x, hipY - hp.y, -hp.z);
  holder.add(root);
  holder.userData.shared = true;   // geometry is shared with the people templates: never dispose
  return holder;
}
