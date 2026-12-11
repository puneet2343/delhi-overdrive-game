/** Realistic vehicle models (CC-BY, Sketchfab; see public/assets/CREDITS.txt), loaded once and
 *  normalised to the game's frame: forward = +x, up = +y, ground at y = 0, centred on x/z. */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';   // models are meshopt-compressed (tools/compress-glb.mjs)
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';
import type { VType } from './vehicles';
import { clamp } from './util';

interface Variant {
  file: string;
  name?: string;        // what the player sees ("get in the ...")
  node?: string;        // object name prefix inside the file (normalised: lower-case, no spaces/underscores)
  wheelsNearby?: boolean;
  length: number;       // target length in metres (used only if the file's own scale is far off)
  flip?: boolean;       // model faces -x after alignment
  skip?: RegExp;        // parts to leave out (e.g. the hardtop of a roadster)
  wheelRe?: RegExp;     // wheel meshes, when their names do not say so
  /** doors cut out of the body so they can open: 4 / 2, scissor (Lamborghini), coach (rear-hinged back doors) */
  doors?: 0 | 2 | 4; scissor?: boolean; coach?: boolean;
  /** the file has real separate doors (outer skin, inner trim, glass): parts whose name (or a parent's) matches hang on
   *  the door pivots instead of being cut out of the body (no holes, a real door shut line and inner panel) */
  doorRe?: RegExp;
  /** head / tail lamp height as a share of the body height (where the lamp lenses sit) */
  head?: number; tail?: number;
  /** the file marks solid paint as see-through (game rips): draw every non-glass part solid */
  opaque?: boolean;
  /** a motorbike whose wheels are not separate parts: tyre + rim triangles are cut out around each axle so they roll */
  bikeWheels?: { r: number };
  /** three-wheeler (auto-rickshaw): the single centre wheel stays one part, the other axle is cut left / right */
  trike?: boolean;
  /** moving parts kept as their own pivots (helicopter rotors): name -> mesh name test */
  parts?: Record<string, RegExp>;
  /** the steering wheel's parts (name of the part or a parent): turned with the front wheels */
  steerRe?: RegExp;
  /** the steering wheel is modelled into one mesh with the dashboard: the mesh (name of it or a parent) to cut it out of */
  steerRing?: RegExp;
  /** dial needles: [test for the needle's own node (its origin is the hub), calibration: [reading (km/h or rpm),
   *  degrees clockwise from the needle's modelled position, as the driver sees it], ascending] */
  needles?: { speedo?: [RegExp, [number, number][]]; tacho?: [RegExp, [number, number][]] };
}

/* Luxury cars only (the city traffic of this map): each is a real model with its own handling (see vehicles.ts). */
const VARIANTS: Record<VType, Variant[]> = {
  car: [
    // Range Rover Sport SVR: real front doors (the rear doors are part of the body shell in this model)
    { file: 'rangerover', name: 'Range Rover Sport SVR', length: 4.88, doors: 2, doorRe: /(^|\s)r?:?Door[LR](6|_Glass4)/i, steerRe: /^r:?SteeringWheel5/i },
    { file: 'rolls', name: 'Rolls-Royce Ghost', length: 5.4, doors: 4, coach: true, flip: true },
    // AMG G 63: four real doors (skin, trim panel, glass), steering wheel and cluster needles
    { file: 'gclass', name: 'Mercedes-AMG G 63', length: 4.87, doors: 4, doorRe: /^G-class_((FL|FR|RL|RR)_door|doorglass_(FL|FR|RL|RR)|(FL|FR|RL|RR)_doorpanel)/i, steerRe: /^G-class_steeringwheel/i },
    { file: 'sclass', name: 'Mercedes S-Class', length: 5.1, doors: 4, doorRe: /sw221_door(panel|glass)?_(F|R)[LR]/i, steerRe: /^sw221_steer\b/i, needles: {
      // read off the cluster in the game (the modelled needles rest at 140 km/h and 1000 rpm)
      speedo: [/^sw221_needle_speedo$/i, [[0, -135], [18, -120], [45, -80], [95, -40], [140, 0], [185, 40], [235, 80], [262, 120]]],
      tacho: [/^sw221_needle_tacho$/i, [[0, -20], [1000, 0], [3000, 40], [5900, 80], [7200, 120]]] } },
    { file: 'bmw7', name: 'BMW 7 Series', length: 5.07, doors: 4, flip: true },
    { file: 'urus', name: 'Lamborghini Urus', length: 5.11, doors: 4, flip: true },
    // everyday Delhi sedan (and the Ola / Uber cab): a model with real separate doors
    { file: 'ciaz', name: 'Maruti Suzuki Ciaz', length: 4.49, doors: 4, doorRe: /door_(lf|rf|lr|rr)_dummy/i, steerRe: /^steer2?$/i },
    { file: 'wagonr', name: 'Maruti Suzuki WagonR', length: 3.6, doors: 4, doorRe: /door_(lf|rf|lr|rr)_dummy/i, steerRe: /^steering_ok$/i },
    { file: 'polo', name: 'Volkswagen Polo', length: 3.97, doors: 4, doorRe: /door_(lf|rf|lr|rr)_dummy/i, steerRe: /^steering_ok$/i, needles: { speedo: [/^speedook$/i, [[0, 0], [40, 60], [90, 120], [160, 180], [230, 240], [245, 255]]] } },
    { file: 'superb', name: 'Skoda Superb', length: 4.86, flip: true, doors: 4, doorRe: /door_(lf|rf|lr|rr)_dummy/i },
    { file: 'fortuner', name: 'Toyota Fortuner', length: 4.8, flip: true, doors: 4, doorRe: /door_(lf|rf|lr|rr)_dummy/i, steerRing: /(^|\s)(painel|interior)/i },
    { file: 'endeavour', name: 'Ford Endeavour', length: 4.9, flip: true, doors: 4, doorRe: /door_(lf|rf|lr|rr)_dummy/i, steerRe: /^volante$/i },
  ],
  police: [{ file: 'dpolice', name: 'Police Car', length: 4.9, wheelRe: /^Object_(29|31|33|35)$/, doors: 4, flip: true }],   // Delhi PCR-style car
  sport: [
    { file: 'lambo', name: 'Lamborghini Aventador Roadster', length: 4.8, skip: /^roof \d/i, doors: 2, scissor: true, doorRe: /_Door[LR]_Set/i, steerRe: /^SteeringWheel[ _]\d+$/i },   // open roof: leave the hardtop panels out
    { file: 'bmw', name: 'BMW M4', length: 4.7, doors: 2 },
    { file: 'merc', name: 'Mercedes SL 65 AMG', length: 4.6, doors: 2 },
  ],
  heli: [{ file: 'ec135', name: 'Helicopter (EC135-type)', length: 12.2, skip: /pilot|^human$|shoes|tops|bottoms|helmet|body7/i,
    parts: { rotor: /^Object_9$/, tail: /^Object_7$/ } }],
  // Indian city bus with its own interior, steering wheel and wheels (HXOBLADE, CC-BY)
  bus: [{ file: 'bluebus', name: 'City Bus', length: 10.5, flip: true, steerRe: /^SteeringWheel_Pivot/i }],
  truck: [{ file: 'truck', length: 6.5, steerRe: /^LCT300095_Steering_Wheel$/i }],
  // CNG auto-rickshaw in Delhi green and yellow (alnmathew, CC-BY; repainted by tools/repaint-auto.mjs)
  auto: [{ file: 'auto3', name: 'Auto Rickshaw', length: 2.65, flip: true, trike: true, wheelRe: /^Rin/i }],
  erick: [{ file: 'auto2', length: 2.7, flip: true }],
  bike: [{ file: 'pulsar', name: 'Motorbike', length: 2.0, bikeWheels: { r: 0.3 } }],   // Indian 135 cc commuter bike
};
/** Types whose models are loaded at start (the rest are not used on this map). */
const LOAD: VType[] = ['car', 'police', 'sport', 'heli', 'bike', 'bus', 'auto'];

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
  const rootBox = new THREE.Box3().setFromObject(root), rootH = rootBox.max.y - rootBox.min.y;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    if (v.skip && v.skip.test(m.name + ' ' + (m.parent?.name ?? '') + ' ' + (m.parent?.parent?.name ?? ''))) return;
    fixOpaque(m);
    if (v.opaque) for (const mat of (Array.isArray(m.material) ? m.material : [m.material]) as THREE.MeshStandardMaterial[]) {
      if (/glass/i.test(mat.name) || mat.opacity < 0.7) continue;
      mat.transparent = false; mat.depthWrite = true; mat.alphaTest = 0; mat.opacity = 1;
    }
    // skip flat ground/shadow planes that some files ship under the model (not flat roof panels)
    const mb = new THREE.Box3().setFromObject(m), s = mb.getSize(new THREE.Vector3());
    if (s.y < 0.02 * Math.max(s.x, s.z) && mb.max.y < rootBox.min.y + 0.06 * rootH) return;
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
  const needleHub: Record<string, THREE.Vector3> = {};
  for (const m of meshes) {
    let geo = m.geometry.clone();
    if ((m as THREE.SkinnedMesh).isSkinnedMesh) {
      // rigged parts (a helicopter whose rotors turn on bones): bake the rest pose into plain geometry
      const sk = m as THREE.SkinnedMesh, pos = geo.attributes.position as THREE.BufferAttribute, p = new THREE.Vector3();
      sk.skeleton.update();
      for (let i = 0; i < pos.count; i++) { sk.getVertexPosition(i, p); pos.setXYZ(i, p.x, p.y, p.z); }
      geo.deleteAttribute('skinIndex'); geo.deleteAttribute('skinWeight');
      geo.computeVertexNormals();
      geo = geo;
    }
    geo.applyMatrix4(m.matrixWorld);
    const mesh = new THREE.Mesh(geo, m.material);
    let chainS = '';
    if (v.steerRe) for (let o: THREE.Object3D | null = m, i = 0; o && i < 6; i++, o = o.parent) if (v.steerRe.test(o.name)) { chainS = o.name; break; }
    if (v.needles) for (const [key, spec] of Object.entries(v.needles)) {
      for (let o: THREE.Object3D | null = m, i = 0; o && i < 4; i++, o = o.parent) if (spec && spec[0].test(o.name)) {
        mesh.userData.needle = key;
        (needleHub[key] ??= new THREE.Vector3().setFromMatrixPosition(o.matrixWorld));
        break;
      }
    }
    if (isWheel(m)) mesh.userData.wheel = true;
    else if (mesh.userData.needle) { /* own pivot below */ }
    else if (chainS) mesh.userData.steerPart = true;
    else if (v.doorRe) {
      let chain = '', o: THREE.Object3D | null = m;
      for (let i = 0; o && i < 8; i++, o = o.parent) chain += o.name + ' ';
      if (v.doorRe.test(chain)) mesh.userData.doorPart = true;
    }
    if (v.steerRing && !mesh.userData.wheel) { let chain = ''; for (let o: THREE.Object3D | null = m, i = 0; o && i < 4; i++, o = o.parent) chain += o.name + ' '; if (v.steerRing.test(chain)) mesh.userData.ringSrc = true; }
    for (const [k, re] of Object.entries(v.parts ?? {})) if (re.test(m.name)) mesh.userData.part = k;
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
  for (const h of Object.values(needleHub)) h.applyMatrix4(rot);
  // size, centre, ground
  const bb = new THREE.Box3().setFromObject(g);
  const size = bb.getSize(new THREE.Vector3());
  const len = size.x;
  let s = 1;
  if (len < v.length * 0.6 || len > v.length * 1.6) s = v.length / len;
  const ctr = bb.getCenter(new THREE.Vector3());
  const fix = new THREE.Matrix4().makeScale(s, s, s).multiply(new THREE.Matrix4().makeTranslation(-ctr.x, -bb.min.y, -ctr.z));
  for (const c of g.children) (c as THREE.Mesh).geometry.applyMatrix4(fix);
  for (const h of Object.values(needleHub)) h.applyMatrix4(fix);
  for (const c of g.children) { const geo = (c as THREE.Mesh).geometry; geo.computeBoundingBox(); geo.computeBoundingSphere(); }
  g.userData.height = size.y * s;
  g.userData.length = len * s;
  g.userData.width = size.z * s;
  g.userData.key = `${v.file}:${v.node ?? ''}`;
  // wheels: every wheel part (tyre, rim, badge...) is cut per corner of the car and hung on one pivot per corner,
  // so the whole wheel rolls and the front ones steer
  if (v.bikeWheels) cutBikeWheels(g, v.bikeWheels.r * (len * s) / v.length);
  const parts = g.children.filter((c) => c.userData.wheel) as THREE.Mesh[];
  for (const w of parts) g.remove(w);
  const named = g.children.filter((c) => c.userData.part) as THREE.Mesh[];
  for (const m of named) g.remove(m);
  if (v.steerRing) for (const m of cutSteeringRing(g)) g.add(m);
  const steerParts = g.children.filter((c) => c.userData.steerPart) as THREE.Mesh[];
  for (const m of steerParts) g.remove(m);
  const needleParts = g.children.filter((c) => c.userData.needle) as THREE.Mesh[];
  for (const m of needleParts) g.remove(m);
  // (before the doors and the body merge: it takes the hub, spokes and buttons inside the rim off the body too)
  const steerWheel = steerParts.length ? steeringPivot(steerParts, g, v.flip || !!FLIPS[g.userData.key]) : null;
  const doors = v.doorRe ? namedDoors(g, v, size.y * s) : v.doors ? cutDoors(g, parts, v, size.y * s) : [];
  const out = mergeByMaterial(g);
  for (const d of doors) out.add(d);
  if (steerWheel) out.add(steerWheel);
  // dial needles: each on a pivot at its hub, turning in the dial's plane (the needle's flat face)
  for (const [key, hub] of Object.entries(needleHub)) {
    const ms = needleParts.filter((m) => m.userData.needle === key);
    const spec = v.needles![key as 'speedo' | 'tacho']!;
    if (!ms.length) continue;
    const pts: THREE.Vector3[] = [];
    for (const m of ms) { const pa = m.geometry.attributes.position; for (let i = 0; i < pa.count; i++) pts.push(new THREE.Vector3().fromBufferAttribute(pa, i)); }
    const nrm = thinAxis(pts, v.flip || !!FLIPS[g.userData.key]);
    const tmp = new THREE.Group();
    for (const m of ms) { m.geometry.translate(-hub.x, -hub.y, -hub.z); m.userData = {}; tmp.add(m); }
    const piv = mergeByMaterial(tmp);
    piv.position.copy(hub);
    piv.userData = { needle: key, axis: [nrm.x, nrm.y, nrm.z], table: spec[1] };
    out.add(piv);
  }
  // moving parts (rotors): one pivot each, at the middle of the part
  const byPart = new Map<string, THREE.Mesh[]>();
  for (const m of named) { const k = m.userData.part as string; if (!byPart.has(k)) byPart.set(k, []); byPart.get(k)!.push(m); }
  for (const [k, list] of byPart) {
    const bb = new THREE.Box3();
    for (const m of list) { m.geometry.computeBoundingBox(); bb.union(m.geometry.boundingBox!); }
    const c = bb.getCenter(new THREE.Vector3()), sz = bb.getSize(new THREE.Vector3());
    const tmp = new THREE.Group();
    for (const m of list) { m.geometry.translate(-c.x, -c.y, -c.z); m.userData = {}; tmp.add(m); }
    const pivot = mergeByMaterial(tmp);
    pivot.position.copy(c);
    // spin axis = the thinnest direction of the part (a rotor disc)
    const axis = sz.x < sz.y && sz.x < sz.z ? 'x' : sz.y < sz.z ? 'y' : 'z';
    pivot.userData = { part: k, axis };
    out.add(pivot);
  }
  const corners = new Map<string, THREE.Mesh[]>();
  // a three-wheeler: the end whose wheel parts sit closest to the centre line has the single wheel
  let single = 0;
  if (v.trike) {
    const sum = [0, 0], cnt = [0, 0];
    for (const w of parts) { const p = w.geometry.attributes.position; for (let i = 0; i < p.count; i++) { const e = p.getX(i) > 0 ? 0 : 1; sum[e] += Math.abs(p.getZ(i)); cnt[e]++; } }
    single = sum[0] / Math.max(1, cnt[0]) < sum[1] / Math.max(1, cnt[1]) ? 1 : -1;
  }
  for (const w of parts) {
    const geo = w.geometry.index ? w.geometry.toNonIndexed() : w.geometry;
    const pos = geo.attributes.position;
    const byCorner = new Map<string, number[]>();
    for (let t = 0; t < pos.count; t += 3) {
      const cx = (pos.getX(t) + pos.getX(t + 1) + pos.getX(t + 2)) / 3, cz = (pos.getZ(t) + pos.getZ(t + 1) + pos.getZ(t + 2)) / 3;
      const k = (cx > 0 ? 'f' : 'r') + (v.bikeWheels || (single && Math.sign(cx) === single) ? '' : cz > 0 ? 'R' : 'L');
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
  if (corners.size !== (v.bikeWheels ? 2 : v.trike ? 3 : 4)) {   // unexpected layout: keep the wheels as they were (static)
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

/** The direction a flat set of points spreads least (the normal of a disc / a flat needle), pointing back towards
 *  the driver (the rear of the car). */
function thinAxis(pts: THREE.Vector3[], flip: boolean): THREE.Vector3 {
  const c = new THREE.Vector3();
  for (const p of pts) c.add(p);
  c.multiplyScalar(1 / Math.max(1, pts.length));
  const C = [0, 0, 0, 0, 0, 0];
  for (const p of pts) { const x = p.x - c.x, y = p.y - c.y, z = p.z - c.z; C[0] += x * x; C[1] += x * y; C[2] += x * z; C[3] += y * y; C[4] += y * z; C[5] += z * z; }
  const tr = C[0] + C[3] + C[5];
  let n = new THREE.Vector3(1, 0.3, 0.1).normalize();
  for (let i = 0; i < 60; i++) n = new THREE.Vector3(
    (tr - C[0]) * n.x - C[1] * n.y - C[2] * n.z,
    -C[1] * n.x + (tr - C[3]) * n.y - C[4] * n.z,
    -C[2] * n.x - C[4] * n.y + (tr - C[5]) * n.z).normalize();
  if (n.x * (flip ? -1 : 1) > 0) n.negate();
  return n;
}

/** The steering wheel on its own pivot. The named rim gives the disc: its plane (the direction the points spread
 *  least, from their covariance), its centre (the middle of the rim's extent in that plane, so a heavy bottom
 *  spoke does not pull it off) and radius. Everything else lying inside that disc (airbag / hub, spokes, buttons,
 *  badge) turns with it; the column and the dashboard behind it stay. The axis points back at the driver. */
/** A steering wheel modelled into one mesh with the dashboard: split that mesh into its connected pieces, find the
 *  ring the size of a steering wheel at hand height, and take it out together with every piece inside its disc (hub,
 *  spokes, badge), as the wheel's own parts. */
function cutSteeringRing(g: THREE.Group): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  const srcs = g.children.filter((c) => (c as THREE.Mesh).isMesh && c.userData.ringSrc) as THREE.Mesh[];
  type Comp = { m: THREE.Mesh; tris: number[]; c: THREE.Vector3; n: THREE.Vector3; R: number; ring: boolean };
  const comps: Comp[] = [];
  for (const m of srcs) {
    const geo = m.geometry, pos = geo.attributes.position, nv = pos.count;
    const index = geo.index ? geo.index.array : null, nt = (index ? index.length : nv) / 3;
    const vi = (t: number, j: number) => (index ? index[t * 3 + j] : t * 3 + j);
    const par = new Int32Array(nv); for (let i = 0; i < nv; i++) par[i] = i;
    const find = (i: number) => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
    const uni = (a: number, b: number) => { a = find(a); b = find(b); if (a !== b) par[a] = b; };
    const at = new Map<string, number>();
    for (let i = 0; i < nv; i++) { const k = `${Math.round(pos.getX(i) * 2e3)},${Math.round(pos.getY(i) * 2e3)},${Math.round(pos.getZ(i) * 2e3)}`; const o = at.get(k); if (o === undefined) at.set(k, i); else uni(i, o); }
    for (let t = 0; t < nt; t++) { uni(vi(t, 0), vi(t, 1)); uni(vi(t, 0), vi(t, 2)); }
    const byRoot = new Map<number, number[]>();
    for (let t = 0; t < nt; t++) { const r = find(vi(t, 0)); let l = byRoot.get(r); if (!l) byRoot.set(r, l = []); l.push(t); }
    for (const tris of byRoot.values()) {
      const pts: THREE.Vector3[] = [];
      const step = Math.max(1, Math.floor(tris.length / 300));
      for (let i = 0; i < tris.length; i += step) for (let j = 0; j < 3; j++) pts.push(new THREE.Vector3().fromBufferAttribute(pos, vi(tris[i], j)));
      const bb = new THREE.Box3().setFromPoints(pts), sz = bb.getSize(new THREE.Vector3());
      const c = bb.getCenter(new THREE.Vector3());
      let n = new THREE.Vector3(1, 0, 0), R = 0, ring = false;
      if (sz.length() < 0.8 && sz.length() > 0.25 && pts.length >= 24) {
        const C = [0, 0, 0, 0, 0, 0];
        for (const p of pts) { const x = p.x - c.x, y = p.y - c.y, z = p.z - c.z; C[0] += x * x; C[1] += x * y; C[2] += x * z; C[3] += y * y; C[4] += y * z; C[5] += z * z; }
        const tr = C[0] + C[3] + C[5];
        for (let i = 0; i < 60; i++) n = new THREE.Vector3((tr - C[0]) * n.x - C[1] * n.y - C[2] * n.z, -C[1] * n.x + (tr - C[3]) * n.y - C[4] * n.z, -C[2] * n.x - C[4] * n.y + (tr - C[5]) * n.z).normalize();
        let thick = 0, inner = 0;
        for (const p of pts) { const d = p.clone().sub(c), ax = d.dot(n); thick = Math.max(thick, Math.abs(ax)); R = Math.max(R, Math.sqrt(Math.max(0, d.lengthSq() - ax * ax))); }
        for (const p of pts) { const d = p.clone().sub(c), ax = d.dot(n); if (Math.sqrt(Math.max(0, d.lengthSq() - ax * ax)) < R * 0.6) inner++; }
        // a rim: 30-52 cm across, thin, round (no points in the middle), at hand height, tilted towards the driver
        ring = R > 0.15 && R < 0.26 && thick < 0.07 && inner < pts.length * 0.12 && c.y > 0.6 && c.y < 1.4 && Math.abs(n.x) > 0.5;
      }
      comps.push({ m, tris, c, n, R, ring });
    }
  }
  const rings = comps.filter((q) => q.ring);
  if (!rings.length) { console.warn('steering ring not found', srcs.map((m) => m.name)); return out; }
  // the driver's: the largest ring (a horn pad or a speaker grille is smaller)
  const rim = rings.sort((a, b) => b.R - a.R)[0];
  const take = new Map<THREE.Mesh, Set<number>>();
  for (const q of comps) {
    let inside = q === rim;
    if (!inside) {
      const pos = q.m.geometry.attributes.position, idx = q.m.geometry.index?.array;
      let ok = 0, all = 0;
      for (let i = 0; i < q.tris.length; i += Math.max(1, Math.floor(q.tris.length / 100))) for (let j = 0; j < 3; j++) {
        const p = new THREE.Vector3().fromBufferAttribute(pos, idx ? idx[q.tris[i] * 3 + j] : q.tris[i] * 3 + j).sub(rim.c);
        const ax = p.dot(rim.n), rad = Math.sqrt(Math.max(0, p.lengthSq() - ax * ax)); all++;
        if (rad <= rim.R * 1.03 && Math.abs(ax) < 0.09) ok++;
      }
      inside = all > 0 && ok >= all * 0.97;
    }
    if (inside) { let s = take.get(q.m); if (!s) take.set(q.m, s = new Set()); for (const t of q.tris) s.add(t); }
  }
  for (const [m, tset] of take) {
    const geo = m.geometry, idx = geo.index?.array, nt = (idx ? idx.length : geo.attributes.position.count) / 3;
    const keep: number[] = [], got: number[] = [];
    for (let t = 0; t < nt; t++) for (let j = 0; j < 3; j++) (tset.has(t) ? got : keep).push(idx ? idx[t * 3 + j] : t * 3 + j);
    const part = new THREE.BufferGeometry();
    for (const name of Object.keys(geo.attributes)) {
      const a = geo.attributes[name] as THREE.BufferAttribute, k = a.itemSize, arr = new Float32Array(got.length * k);
      got.forEach((v, i) => { for (let q = 0; q < k; q++) arr[i * k + q] = a.getComponent(v, q); });
      part.setAttribute(name, new THREE.BufferAttribute(arr, k));
    }
    geo.setIndex(keep);
    const pm = new THREE.Mesh(part, m.material); pm.userData.steerPart = true; out.push(pm);
  }
  return out;
}

function steeringPivot(rim: THREE.Mesh[], g: THREE.Group, flip: boolean): THREE.Object3D | null {
  const pts: THREE.Vector3[] = [];
  const sample = (m: THREE.Mesh, max: number, out: THREE.Vector3[]) => {
    const pos = m.geometry.attributes.position, step = Math.max(1, Math.floor(pos.count / max));
    for (let i = 0; i < pos.count; i += step) out.push(new THREE.Vector3().fromBufferAttribute(pos, i));
  };
  for (const m of rim) sample(m, 800, pts);
  if (pts.length < 12) return null;
  const c = new THREE.Vector3();
  for (const p of pts) c.add(p);
  c.multiplyScalar(1 / pts.length);
  const C = [0, 0, 0, 0, 0, 0];   // xx xy xz yy yz zz
  for (const p of pts) { const x = p.x - c.x, y = p.y - c.y, z = p.z - c.z; C[0] += x * x; C[1] += x * y; C[2] += x * z; C[3] += y * y; C[4] += y * z; C[5] += z * z; }
  // smallest-spread direction = largest of (trace I - C): power iteration
  const tr = C[0] + C[3] + C[5];
  const M = (q: THREE.Vector3) => new THREE.Vector3(
    (tr - C[0]) * q.x - C[1] * q.y - C[2] * q.z,
    -C[1] * q.x + (tr - C[3]) * q.y - C[4] * q.z,
    -C[2] * q.x - C[4] * q.y + (tr - C[5]) * q.z);
  let n = new THREE.Vector3(1, 0.3, 0.1).normalize();
  for (let i = 0; i < 60; i++) n = M(n).normalize();
  if (n.x * (flip ? -1 : 1) > 0) n.negate();   // towards the driver = towards the back of the car
  // centre: middle of the rim's extent along two directions in its plane
  const u = new THREE.Vector3(0, 1, 0).projectOnPlane(n).normalize(), w = new THREE.Vector3().crossVectors(n, u);
  let u0 = Infinity, u1 = -Infinity, w0 = Infinity, w1 = -Infinity, a = 0;
  for (const p of pts) { const d = p.clone().sub(c); const pu = d.dot(u), pw = d.dot(w); u0 = Math.min(u0, pu); u1 = Math.max(u1, pu); w0 = Math.min(w0, pw); w1 = Math.max(w1, pw); a += d.dot(n); }
  const ctr = c.clone().addScaledVector(u, (u0 + u1) / 2).addScaledVector(w, (w0 + w1) / 2).addScaledVector(n, a / pts.length);
  const R = Math.max(u1 - u0, w1 - w0) / 2;
  // parts inside the disc: (nearly) every point within the rim and just in front of / behind its plane
  const inside: THREE.Mesh[] = [];
  for (const ch of [...g.children]) {
    const m = ch as THREE.Mesh;
    if (!m.isMesh || m.userData.wheel || m.userData.doorPart || m.userData.part || m.userData.steerPart) continue;
    const bb = m.geometry.boundingBox ?? (m.geometry.computeBoundingBox(), m.geometry.boundingBox!);
    if (bb.getSize(new THREE.Vector3()).length() > R * 2.4 || bb.distanceToPoint(ctr) > R) continue;
    const q: THREE.Vector3[] = []; sample(m, 300, q);
    let ok = 0;
    for (const p of q) { const d = p.clone().sub(ctr), ax = d.dot(n), rad = Math.sqrt(Math.max(0, d.lengthSq() - ax * ax)); if (rad <= R * 1.03 && ax > -0.07 && ax < 0.11) ok++; }
    if (q.length && ok >= q.length * 0.97) inside.push(m);
  }
  for (const m of inside) g.remove(m);
  const tmp = new THREE.Group();
  for (const m of [...rim, ...inside]) { m.geometry.translate(-ctr.x, -ctr.y, -ctr.z); m.userData = {}; tmp.add(m); }
  const pivot = mergeByMaterial(tmp);
  pivot.position.copy(ctr);
  pivot.userData = { steer: true, axis: [n.x, n.y, n.z], hubParts: inside.length, radius: +R.toFixed(3) };
  return pivot;
}

/** Cut each wheel (tyre, rim, disc) of a one-piece motorbike out of the frame: triangles inside the wheel circle
 *  around the front / rear axle, in the middle plane of the bike (the fork legs and exhaust sit wider). */
function cutBikeWheels(g: THREE.Group, r: number) {
  const ground: number[] = [];
  for (const c of g.children) {
    const pos = (c as THREE.Mesh).geometry.attributes.position;
    for (let i = 0; i < pos.count; i++) if (pos.getY(i) < 0.03 && Math.abs(pos.getZ(i)) < 0.08) ground.push(pos.getX(i));
  }
  if (ground.length < 4) return;
  const mid = (Math.min(...ground) + Math.max(...ground)) / 2;
  const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  const axles = [avg(ground.filter((x) => x > mid)), avg(ground.filter((x) => x <= mid))];
  for (const c of [...g.children]) {
    const m = c as THREE.Mesh;
    const src = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry;
    const pos = src.attributes.position, nt = pos.count / 3;
    const isW = new Uint8Array(nt);
    let any = false;
    for (let t = 0; t < nt; t++) {
      let ok = true;
      for (let j = 0; j < 3 && ok; j++) {
        const i = t * 3 + j, x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
        ok = Math.abs(z) < 0.075 && axles.some((ax) => Math.hypot(x - ax, y - r) < r * 1.03);
      }
      if (ok) { isW[t] = 1; any = true; }
    }
    if (!any) continue;
    const sub = (want: number) => {
      const part = new THREE.BufferGeometry();
      const tris: number[] = [];
      for (let t = 0; t < nt; t++) if (isW[t] === want) tris.push(t * 3);
      if (!tris.length) return null;
      for (const name of Object.keys(src.attributes)) {
        const a = src.attributes[name] as THREE.BufferAttribute, n = a.itemSize, arr = new Float32Array(tris.length * 3 * n);
        let o = 0;
        for (const t0 of tris) for (let j = 0; j < 3; j++) for (let q = 0; q < n; q++) arr[o++] = a.getComponent(t0 + j, q);
        part.setAttribute(name, new THREE.BufferAttribute(arr, n));
      }
      return part;
    };
    const w = sub(1), rest = sub(0);
    if (w) { const wm = new THREE.Mesh(w, m.material); wm.userData.wheel = true; g.add(wm); }
    if (rest) m.geometry = rest; else g.remove(m);
  }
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
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const files = new Set<string>();
  LOAD.forEach((t) => VARIANTS[t].forEach((v) => files.add(v.file)));
  const scenes = new Map<string, THREE.Object3D>();
  await MeshoptSimplifier.ready.catch(() => undefined);
  await Promise.all([...files].map(async (f) => {
    try { scenes.set(f, (await loader.loadAsync(`${base}/assets/models/${f}.glb`)).scene); }
    catch (e) { console.warn('model failed', f, e); }
  }));
  for (const [type, vs] of Object.entries(VARIANTS) as [VType, Variant[]][]) {
    if (!LOAD.includes(type)) continue;
    const list: THREE.Group[] = [];
    for (const v of vs) {
      const sc = scenes.get(v.file);
      const g = sc && extract(sc, v);
      if (!g) continue;
      if (v.flip || FLIPS[g.userData.key]) g.rotation.y = Math.PI;
      const holder = new THREE.Group();
      holder.add(g);
      holder.userData = { ...g.userData, name: v.name, file: v.file };
      if (type !== 'heli') holder.userData.lamps = findLamps(holder, v);
      try { const lod = buildLod(holder); if (lod) lods.set(holder, lod); } catch (e) { console.warn('lod failed', v.file, e); }
      // middle distance (about 18-60 m): a quarter of the triangles, small trim dropped, still throws a shadow
      if (type !== 'heli') try { const mid = buildLod(holder, 0.25, 0.02, true, false); if (mid) mids.set(holder, mid); } catch (e) { console.warn('mid lod failed', v.file, e); }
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
      // window glass modelled near-white (Range Rover Sport) reads as frosted from inside: give it a dark tint
      if (!/light|lamp|signal|indicator/i.test(mat.name) && !mat.map && mat.color.r + mat.color.g + mat.color.b > 0.9) mat.color.setRGB(0.1, 0.12, 0.13);
      // still shiny, but as glass (Fresnel), not a metal mirror: a metallic window shows the bright sky as milky haze from inside
      mat.roughness = Math.min(mat.roughness, 0.1); mat.metalness = /light|lamp|signal|indicator/i.test(mat.name) ? Math.max(mat.metalness, 0.3) : 0.15;
    }
  });
}

/* Real doors from the file: every door part is split by side (some files put both sides in one mesh) and, for four
   doors, into front / rear by where the part sits along the car. Each door hangs on its front edge (coach: rear edge),
   on the outer skin, so it swings out the way a real door does. */
function namedDoors(g: THREE.Group, v: Variant, H: number): THREE.Group[] {
  const fd = v.flip ? -1 : 1;
  const src = g.children.filter((c) => c.userData.doorPart) as THREE.Mesh[];
  if (!src.length) { console.warn('no door parts found', v.file); return []; }
  for (const m of src) g.remove(m);
  // part centres along the car, to split front / rear doors
  const cu = src.map((m) => { m.geometry.computeBoundingBox(); const b = m.geometry.boundingBox!; return ((b.min.x + b.max.x) / 2) * fd; });
  let split = -Infinity;
  if (v.doors === 4) {
    let a = Math.min(...cu), b = Math.max(...cu);
    for (let it = 0; it < 12; it++) {
      const A = cu.filter((u) => Math.abs(u - a) <= Math.abs(u - b)), B = cu.filter((u) => Math.abs(u - a) > Math.abs(u - b));
      if (A.length) a = A.reduce((x, y) => x + y, 0) / A.length;
      if (B.length) b = B.reduce((x, y) => x + y, 0) / B.length;
    }
    split = (a + b) / 2;
  }
  const lists = new Map<string, THREE.Mesh[]>();
  src.forEach((m, i) => {
    const geo = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry;
    const pos = geo.attributes.position;
    const sides: Record<string, number[]> = { R: [], L: [] };
    for (let t = 0; t < pos.count; t += 3) sides[(pos.getZ(t) + pos.getZ(t + 1) + pos.getZ(t + 2)) > 0 ? 'R' : 'L'].push(t);
    for (const s of ['R', 'L']) {
      const tris = sides[s];
      if (!tris.length) continue;
      const part = new THREE.BufferGeometry();
      for (const name of Object.keys(geo.attributes)) {
        const a = geo.attributes[name] as THREE.BufferAttribute, n = a.itemSize, arr = new Float32Array(tris.length * 3 * n);
        let o = 0;
        for (const t0 of tris) for (let j = 0; j < 3; j++) for (let q = 0; q < n; q++) arr[o++] = a.getComponent(t0 + j, q);
        part.setAttribute(name, new THREE.BufferAttribute(arr, n));
      }
      const k = (cu[i] > split ? 'F' : 'R') + s;
      let l = lists.get(k); if (!l) lists.set(k, l = []);
      l.push(new THREE.Mesh(part, m.material));
    }
  });
  const out: THREE.Group[] = [];
  for (const [k, list] of lists) {
    const bb = new THREE.Box3();
    for (const m of list) { m.geometry.computeBoundingBox(); bb.union(m.geometry.boundingBox!); }
    const side = k[1] === 'R' ? 1 : -1;
    const u0 = Math.min(bb.min.x * fd, bb.max.x * fd), u1 = Math.max(bb.min.x * fd, bb.max.x * fd);
    const coach = !!v.coach && k[0] === 'R';
    const hu = coach ? u0 + 0.02 : u1 - 0.02;
    const zOut = side > 0 ? bb.max.z : bb.min.z;
    const hinge = new THREE.Vector3(hu * fd, v.scissor ? 0.62 * H : 0, zOut - side * 0.03);
    const tmp = new THREE.Group();
    for (const m of list) { m.geometry.translate(-hinge.x, -hinge.y, -hinge.z); tmp.add(m); }
    const pivot = mergeByMaterial(tmp);
    pivot.position.copy(hinge);
    pivot.userData = { door: k, side, fd, kind: v.scissor ? 'scissor' : coach ? 'coach' : 'swing', len: u1 - u0 };
    out.push(pivot);
  }
  return out;
}

/** A cut-out door is only the outer skin: give it a trim panel on the inside, and let the body's inner faces show
 *  through the opening (dark cabin sides instead of a see-through hole). */
const twoSided = new Map<THREE.Material, THREE.MeshStandardMaterial>();
const linerMat = new THREE.MeshStandardMaterial({ color: 0x1c1d20, roughness: 0.85, metalness: 0, side: THREE.DoubleSide });
linerMat.name = 'door_liner';
function lineDoor(pivot: THREE.Group, side: number) {
  const geos: THREE.BufferGeometry[] = [];
  pivot.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial;
    if (mat.transparent && mat.opacity < 0.9) return;   // glass stays glass
    const g = (m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone());
    for (const n of Object.keys(g.attributes)) if (n !== 'position') g.deleteAttribute(n);
    g.translate(0, 0, -side * 0.03);
    geos.push(g);
  });
  if (!geos.length) return;
  try {
    const merged = mergeGeometries(geos, false);
    if (!merged) return;
    merged.computeVertexNormals();
    const liner = new THREE.Mesh(merged, linerMat);
    liner.castShadow = false;
    pivot.add(liner);
  } catch { /* odd attributes: skip the liner */ }
}

/* ---------------- doors ----------------
   The body shell is one piece in these files, so each door is cut out of it: every triangle on the side of the car
   between the wheel arches (sill to window top) goes to that door. The door hangs on a pivot at its hinge. */
function cutDoors(g: THREE.Group, wheels: THREE.Mesh[], v: Variant, H: number): THREE.Group[] {
  const fd = v.flip ? -1 : 1;                       // nose direction along x in this frame
  const wb = new THREE.Box3();
  for (const w of wheels) { w.geometry.computeBoundingBox(); wb.union(w.geometry.boundingBox!); }
  if (wb.isEmpty()) return [];
  const r = (wb.max.y - wb.min.y) / 2, cy = wb.min.y + r;
  const uF = (fd > 0 ? wb.max.x : -wb.min.x) - r, uR = (fd > 0 ? wb.min.x : -wb.max.x) + r;   // axles, along the nose
  const base = uF - uR;
  // half width of the body at door height (mirrors left out)
  const zs: number[] = [];
  for (const c of g.children) {
    const pos = (c as THREE.Mesh).geometry.attributes.position;
    const step = Math.max(1, Math.floor(pos.count / 3000));
    for (let i = 0; i < pos.count; i += step) { const y = pos.getY(i); if (y > 0.3 * H && y < 0.6 * H) zs.push(Math.abs(pos.getZ(i))); }
  }
  zs.sort((a, b) => a - b);
  const hw = zs.length ? zs[Math.floor(zs.length * 0.985)] : 0.9;
  const uA = uF - r - 0.1;                                          // front door leading edge (behind the front arch)
  const two = v.doors === 2;
  const uB = uA - (two ? 1.32 : 1.1) * Math.min(1.15, base / (two ? 2.7 : 2.95));   // B pillar
  const uC = Math.max(uR + r * 0.35, uB - 1.02 * Math.min(1.15, base / 2.95));     // rear door trailing edge
  const keys: { k: string; u0: number; u1: number; s: number; rear: boolean }[] = [];
  for (const s of [1, -1]) {
    keys.push({ k: (s > 0 ? 'FR' : 'FL'), u0: uB, u1: uA, s, rear: false });
    if (!two) keys.push({ k: (s > 0 ? 'RR' : 'RL'), u0: uC, u1: uB, s, rear: true });
  }
  const inset = (y: number) => 0.13 + 0.17 * Math.min(1, Math.max(0, (y - 0.55 * H) / (0.35 * H)));
  const pick = (x: number, y: number, z: number): number => {
    if (y < 0.17 * H || y > 0.93 * H) return -1;
    if (Math.abs(z) < hw - inset(y)) return -1;
    const u = x * fd;
    if (Math.hypot(u - uF, y - cy) < r + 0.1 || Math.hypot(u - uR, y - cy) < r + 0.12) return -1;   // wheel arches
    for (let i = 0; i < keys.length; i++) { const d = keys[i]; if (Math.sign(z) === d.s && u > d.u0 && u <= d.u1) return i; }
    return -1;
  };
  const doorMeshes: THREE.Mesh[][] = keys.map(() => []);
  for (const c of [...g.children]) {
    const m = c as THREE.Mesh;
    const src = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry;
    const pos = src.attributes.position;
    const which = new Int8Array(pos.count / 3);
    let any = false;
    for (let t = 0; t < pos.count / 3; t++) {
      const i = t * 3;
      const x = (pos.getX(i) + pos.getX(i + 1) + pos.getX(i + 2)) / 3, y = (pos.getY(i) + pos.getY(i + 1) + pos.getY(i + 2)) / 3, z = (pos.getZ(i) + pos.getZ(i + 1) + pos.getZ(i + 2)) / 3;
      let w = pick(x, y, z);
      // the whole triangle must lie in the door (long strips running down the car stay on the body)
      if (w >= 0) for (let j = 0; j < 3 && w >= 0; j++) {
        const u = pos.getX(i + j) * fd, d = keys[w];
        if (u < d.u0 - 0.06 || u > d.u1 + 0.06 || Math.sign(pos.getZ(i + j)) !== d.s) w = -1;
      }
      which[t] = w;
      if (which[t] >= 0) any = true;
    }
    if (!any) continue;
    const sub = (sel: number) => {
      const tris: number[] = [];
      for (let t = 0; t < which.length; t++) if (which[t] === sel) tris.push(t * 3);
      if (!tris.length) return null;
      const part = new THREE.BufferGeometry();
      for (const name of Object.keys(src.attributes)) {
        const a = src.attributes[name] as THREE.BufferAttribute, n = a.itemSize;
        const arr = new Float32Array(tris.length * 3 * n);
        let o = 0;
        for (const t0 of tris) for (let j = 0; j < 3; j++) for (let q = 0; q < n; q++) arr[o++] = a.getComponent(t0 + j, q);
        part.setAttribute(name, new THREE.BufferAttribute(arr, n));
      }
      return part;
    };
    const body = sub(-1);
    for (let k = 0; k < keys.length; k++) { const d = sub(k); if (d) doorMeshes[k].push(new THREE.Mesh(d, m.material)); }
    if (body) m.geometry = body; else g.remove(m);
  }
  const out: THREE.Group[] = [];
  keys.forEach((d, i) => {
    const list = doorMeshes[i];
    const tris = list.reduce((n, m) => n + m.geometry.attributes.position.count / 3, 0);
    if (tris < 40) { for (const m of list) g.add(m); return; }   // nothing much there: leave it on the body
    const coach = v.coach && d.rear;
    const hu = coach ? d.u0 : d.u1;                                   // hinge along the car
    const hinge = new THREE.Vector3(hu * fd, v.scissor ? 0.62 * H : 0, d.s * (hw - 0.04));
    const tmp = new THREE.Group();
    for (const m of list) { m.geometry.translate(-hinge.x, -hinge.y, -hinge.z); tmp.add(m); }
    const pivot = mergeByMaterial(tmp);
    pivot.position.copy(hinge);
    pivot.userData = { door: d.k, side: d.s, fd, kind: v.scissor ? 'scissor' : coach ? 'coach' : 'swing', len: d.u1 - d.u0 };
    lineDoor(pivot, d.s);
    out.push(pivot);
  });
  // the body shell around the openings: draw both faces so its inside shows (no see-through holes)
  if (out.length) for (const c of g.children) {
    const m = c as THREE.Mesh;
    const mats = (Array.isArray(m.material) ? m.material : [m.material]) as THREE.MeshStandardMaterial[];
    m.material = mats.map((x) => { if (x.transparent && x.opacity < 0.9) return x; let y = twoSided.get(x); if (!y) { y = x.clone(); y.side = THREE.DoubleSide; twoSided.set(x, y); } return y; }) as unknown as THREE.Material;
    if (mats.length === 1) m.material = (m.material as unknown as THREE.Material[])[0];
  }
  return out;
}

const lodMats = new Map<string, THREE.Material>();   // original material id + whether the stand-in has UVs
/** One shared material for every baked-colour stand-in part (far cars, mid-distance plain parts): same shader, no switching. */
const bakedMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.35 });
bakedMat.name = 'lod_baked';
const texAvgCache = new WeakMap<object, THREE.Color>();
/** Average colour of a texture (drawn down to 4x4), in linear space; white if it can't be read. */
function texAvg(t: THREE.Texture | null | undefined): THREE.Color {
  const img = t?.image as CanvasImageSource | undefined;
  if (!img) return new THREE.Color(1, 1, 1);
  const hit = texAvgCache.get(img as object);
  if (hit) return hit;
  let c = new THREE.Color(1, 1, 1);
  try {
    const cv = document.createElement('canvas'); cv.width = cv.height = 4;
    const x = cv.getContext('2d', { willReadFrequently: true })!;
    x.drawImage(img, 0, 0, 4, 4);
    const d = x.getImageData(0, 0, 4, 4).data;
    let r = 0, g = 0, b = 0;
    for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
    c = new THREE.Color().setRGB(r / 16 / 255, g / 16 / 255, b / 16 / 255, THREE.SRGBColorSpace);
  } catch { /* unreadable: keep white */ }
  texAvgCache.set(img as object, c);
  return c;
}
/** The colour a part shows from a distance: base colour x texture average; glass as dark tinted glass. */
function tintOf(mat: THREE.Material): THREE.Color {
  const m = mat as THREE.MeshStandardMaterial;
  if ((m.transparent && m.opacity < 0.8) || /glass|_gla|window|windshield/i.test(m.name)) return new THREE.Color(0.05, 0.06, 0.075);
  const c = (m.color ? m.color.clone() : new THREE.Color(0.5, 0.5, 0.5)).multiply(texAvg(m.map));
  if (m.emissive && m.emissiveIntensity) c.add(m.emissive.clone().multiplyScalar(Math.min(1, m.emissiveIntensity) * 0.5));
  return c;
}

/**
 * Stand-in for a car seen from a distance: every part (body, wheels, doors) welded and cut down to `ratio` of its
 * triangles, tiny bits dropped. `flat`: the whole car is one mesh with its colours baked in (one draw call, far cars);
 * otherwise textured / see-through parts keep their own material and all plain parts are merged into one baked mesh.
 */
/** Weld vertices that share a position (and the same uv / colour) within tol: a fast stand-in for mergeVertices
 *  (numeric position keys, one pass; a clash in the other attributes falls back to a string key), so the simplifier
 *  sees one connected surface. Positions come out as plain floats. */
function weld(g: THREE.BufferGeometry, tol: number): THREE.BufferGeometry {
  const pa = g.attributes.position, n = pa.count, inv = 1 / tol;
  const extra = Object.keys(g.attributes).filter((a) => a !== 'position').map((name) => ({ name, a: g.attributes[name] as THREE.BufferAttribute }));
  const outs = extra.map((e) => new Float32Array(n * e.a.itemSize));
  const remap = new Uint32Array(n), pos = new Float32Array(n * 3);
  const map = new Map<number, number>(), clash = new Map<string, number>();
  const same = (i: number, j: number) => {
    for (let e = 0; e < extra.length; e++) {
      const a = extra[e].a, o = outs[e], sz = a.itemSize;
      for (let c = 0; c < sz; c++) if (Math.abs(a.getComponent(i, c) - o[j * sz + c]) > 1e-3) return false;
    }
    return true;
  };
  let k = 0;
  for (let i = 0; i < n; i++) {
    const x = pa.getX(i), y = pa.getY(i), z = pa.getZ(i);
    // +2^16 keeps each quantised coordinate positive within +-6.5 m at 0.1 mm (cars are smaller): fits a double exactly
    const qx = Math.round(x * inv) + 65536, qy = Math.round(y * inv) + 65536, qz = Math.round(z * inv) + 65536;
    const key = (qx * 131072 + qy) * 131072 + qz;
    let j = map.get(key);
    if (j !== undefined && extra.length && !same(i, j)) {
      let sk = key + '';
      for (const e of extra) for (let c = 0; c < e.a.itemSize; c++) sk += ',' + Math.round(e.a.getComponent(i, c) * 1000);
      j = clash.get(sk);
      if (j === undefined) clash.set(sk, j = k);
    } else if (j === undefined) map.set(key, j = k);
    if (j === k) {
      pos[k * 3] = x; pos[k * 3 + 1] = y; pos[k * 3 + 2] = z;
      for (let e = 0; e < extra.length; e++) { const a = extra[e].a, sz = a.itemSize; for (let c = 0; c < sz; c++) outs[e][k * sz + c] = a.getComponent(i, c); }
      k++;
    }
    remap[i] = j;
  }
  const src = g.index ? g.index.array : null, m = src ? src.length : n, idx = new Uint32Array(m);
  for (let i = 0; i < m; i++) idx[i] = remap[src ? src[i] : i];
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos.slice(0, k * 3), 3));
  extra.forEach((e, q) => out.setAttribute(e.name, new THREE.BufferAttribute(outs[q].slice(0, k * e.a.itemSize), e.a.itemSize)));
  out.setIndex(new THREE.BufferAttribute(idx, 1));
  return out;
}

function buildLod(holder: THREE.Group, ratio = 0.06, minPart = 0.06, shadow = false, flat = true): THREE.Group | null {
  if (!MeshoptSimplifier.supported) return null;
  holder.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(holder.matrixWorld).invert();
  const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
  holder.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh || !m.visible) return;
    const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.Material;
    // only position (+ uv) of the part, its own index kept (un-indexing and welding back was most of the load time)
    const src = m.geometry, g = new THREE.BufferGeometry();
    // plain floats (a file may store positions packed in 16 bits, which the transform below would overflow)
    const sp = src.attributes.position, fp = new Float32Array(sp.count * 3);
    for (let i = 0; i < sp.count; i++) { fp[i * 3] = sp.getX(i); fp[i * 3 + 1] = sp.getY(i); fp[i * 3 + 2] = sp.getZ(i); }
    g.setAttribute('position', new THREE.BufferAttribute(fp, 3));
    if (src.attributes.uv) g.setAttribute('uv', src.attributes.uv.clone());
    if (src.index) g.setIndex(src.index.clone());
    g.morphAttributes = {};
    g.applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
    if (!byMat.has(mat)) byMat.set(mat, []);
    byMat.get(mat)!.push(g);
  });
  const hs = new THREE.Box3().setFromObject(holder).getSize(new THREE.Vector3()), L = Math.max(hs.x, hs.z);
  // buckets: 'baked' (merged, vertex colours) or the material itself (kept, for textured / see-through parts)
  const buckets = new Map<THREE.Material | 'baked', { geos: THREE.BufferGeometry[]; mat: THREE.Material }>();
  for (const [mat, geos] of byMat) {
    const sm = mat as THREE.MeshStandardMaterial;
    const keep = !flat && (!!sm.map || (sm.transparent && sm.opacity < 0.95));
    const key = keep ? mat : 'baked';
    let b = buckets.get(key);
    if (!b) buckets.set(key, b = { geos: [], mat });
    if (!keep) {
      const c = tintOf(mat);
      for (const g of geos) {
        g.deleteAttribute('uv');
        const n = g.attributes.position.count, col = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
        g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      }
    }
    b.geos.push(...geos);
  }
  const out = new THREE.Group();
  for (const [key, { geos, mat }] of buckets) {
    // drop tiny parts (badges, bolts, switches): invisible from far
    const kept = geos.filter((x) => { x.computeBoundingBox(); const sz = x.boundingBox!.getSize(new THREE.Vector3()); return Math.max(sz.x, sz.y, sz.z) >= L * minPart; });
    if (!kept.length) continue;
    const hasUv = kept.every((x) => x.attributes.uv);
    if (!hasUv) for (const x of kept) x.deleteAttribute('uv');
    // all indexed or none (mergeGeometries needs the same)
    if (kept.some((x) => !x.index)) for (const x of kept) if (x.index) { const ni = x.toNonIndexed(); x.setIndex(null); for (const n of Object.keys(ni.attributes)) x.setAttribute(n, ni.attributes[n]); }
    let g = kept.length > 1 ? mergeGeometries(kept, false) : kept[0];
    if (!g) continue;
    g = weld(g, 1e-4);
    const idx = new Uint32Array(g.index!.array);
    const pos = g.attributes.position.array as Float32Array;
    const tris = idx.length / 3;
    const target = Math.min(idx.length, Math.max(36, Math.floor(tris * ratio)) * 3);
    const [cut] = MeshoptSimplifier.simplify(idx, pos, 3, target, 0.02, ['Prune']);
    if (cut.length < 3) continue;
    g.setIndex(new THREE.BufferAttribute(cut, 1));
    g.computeVertexNormals();
    g.computeBoundingSphere();
    let useMat: THREE.Material = bakedMat;
    if (key !== 'baked') {
      // its own copy of the material: the stand-in has no vertex colours / tangents, and sharing one material between
      // meshes that need different shaders makes three.js switch programs on every draw
      const lk = mat.uuid + (hasUv ? ':uv' : ':plain');
      let lm = lodMats.get(lk);
      if (!lm) {
        lm = mat.clone();
        const sm = lm as THREE.MeshStandardMaterial;
        sm.vertexColors = false;
        if (sm.normalMap) sm.normalMap = null;
        if (!hasUv) { sm.map = null; sm.roughnessMap = null; sm.metalnessMap = null; sm.aoMap = null; sm.emissiveMap = null; sm.alphaMap = null; }
        lodMats.set(lk, lm);
      }
      useMat = lm;
    }
    const mesh = new THREE.Mesh(g, useMat);
    mesh.castShadow = shadow; mesh.receiveShadow = false;
    out.add(mesh);
  }
  return out.children.length ? out : null;
}

/** Where the head and tail lamp lenses are: rays shot at the nose and the tail at lamp height. */
function findLamps(holder: THREE.Group, v: Variant) {
  holder.updateMatrixWorld(true);
  const bb = new THREE.Box3().setFromObject(holder);
  const H = bb.max.y - bb.min.y, L = bb.max.x - bb.min.x;
  const meshes: THREE.Mesh[] = [];
  holder.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && !o.parent?.userData.wheel && !o.parent?.userData.door) meshes.push(m); });
  // half width at lamp height
  let hw = (bb.max.z - bb.min.z) / 2 - 0.12;
  const ray = new THREE.Raycaster();
  const probe = (x0: number, dir: number, y: number, z: number) => {
    ray.set(new THREE.Vector3(x0, y, z), new THREE.Vector3(dir, 0, 0)); ray.far = L;
    const h = ray.intersectObjects(meshes, false)[0];
    return h ? h.point.x : null;
  };
  // narrow the lamp spacing until both rays hit the body
  const yh = Math.min(1.0, Math.max(0.58, (v.head ?? 0.47) * H + 0.02)), yt = Math.min(1.15, Math.max(0.72, (v.tail ?? 0.6) * H));
  let zl = hw - 0.25;
  for (let i = 0; i < 6 && probe(bb.max.x + 1, -1, yh, zl) === null; i++) zl -= 0.08;
  const head: number[][] = [], tail: number[][] = [];
  for (const s of [1, -1]) {
    const xf = probe(bb.max.x + 1, -1, yh, s * zl), xr = probe(bb.min.x - 1, 1, yt, s * zl);
    head.push([(xf ?? bb.max.x) + 0.015, yh, s * zl]);
    tail.push([(xr ?? bb.min.x) - 0.015, yt, s * zl]);
  }
  hw = zl;
  return { head, tail, H, L };
}

/** A new instance of a realistic model for this vehicle type (shares geometry/materials), or null. */
let forced: number | null = null;
/** The next vehicleModel() call uses this variant (e.g. the Lamborghini parked at the start). */
/** One copy of every loaded vehicle (full and far-away versions), for warming up shaders while the game loads. */
/**
 * Far-away models, kept apart from userData: three.js copies userData through JSON on every clone, and a mesh in
 * there gets its textures turned into image text each time a car spawns (a half-second freeze).
 */
const lods = new WeakMap<THREE.Object3D, THREE.Group>();
const mids = new WeakMap<THREE.Object3D, THREE.Group>();
export function vehicleLod(o: THREE.Object3D) { return lods.get(o); }
export function vehicleMid(o: THREE.Object3D) { return mids.get(o); }
export function vehicleSamples(): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  for (const list of templates.values()) for (const t of list) {
    out.push(t.clone(true));
    const lod = lods.get(t);
    if (lod) { const c = lod.clone(); c.visible = true; out.push(c); }
    const mid = mids.get(t);
    if (mid) { const c = mid.clone(); c.visible = true; out.push(c); }
  }
  return out;
}
export function forceVariant(i: number | null) { forced = i; }
/** The next vehicleModel() call uses the model from this file (e.g. 'ciaz' for an app cab). */
let forcedFile: string | null = null;
export function forceModel(file: string | null) { forcedFile = file; }
export function vehicleModel(type: VType): THREE.Group | null {
  const list = templates.get(type);
  if (!list) return null;
  const byFile = forcedFile ? list.find((x) => x.userData.file === forcedFile) : undefined;
  const t = byFile ?? list[forced !== null ? Math.min(forced, list.length - 1) : Math.floor(Math.random() * list.length)];
  forced = null; forcedFile = null;
  const c = t.clone(true);
  c.userData = { ...t.userData };
  const lod = lods.get(t);
  if (lod) lods.set(c, lod);
  const mid = mids.get(t);
  if (mid) mids.set(c, mid);
  return c;
}

/* ------------------------------------------------------------------ people */
import { clone as skClone } from 'three/examples/jsm/utils/SkeletonUtils.js';

type Family = 'rp' | 'mx' | 'hik';
export const TURN: Record<Family, number> = { rp: Math.PI / 2, mx: Math.PI / 2, hik: Math.PI / 2 };
type ClipName = 'walk' | 'idle' | 'run' | 'death' | 'pickup';
interface HumanTemplate {
  scene: THREE.Object3D; family: Family; name: string; clips: Partial<Record<ClipName, THREE.AnimationClip>>;
  /** Indian people models (family 'mx', public/assets/models/people): their own facing, role and sex; clips baked on first use */
  turn?: number; role?: CastRole; female?: boolean; baked?: boolean;
}
/** what a person model is dressed as (public/assets/models/people/people.json) */
export type CastRole = 'police' | 'officer' | 'traffic' | 'security' | 'mp' | 'staff' | 'civil';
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
/** Walk / idle / run / fall / get-up for one of the Indian people models, baked the first time it is used (~40 ms). */
function bakeCast(t: HumanTemplate) {
  if (t.baked) return;
  t.baked = true;
  try {
    const eric = humanTemplates.find((x) => x.name === 'rp_eric');
    if (eric && clips.rpWalk) t.clips.walk = bakeRetarget(eric.scene, retarget(clips.rpWalk, eric.scene), t.scene);
    if (eric && clips.rpIdle && t.female) t.clips.idle = bakeRetarget(eric.scene, retarget(clips.rpIdle, eric.scene), t.scene);
    if (mocap) {
      const want: ClipName[] = t.clips.idle ? ['run', 'death', 'pickup'] : ['idle', 'run', 'death', 'pickup'];
      for (const c of want) { const clip = mocap.clips.get(c === 'pickup' ? 'picking_up' : c); if (clip) t.clips[c] = bakeRetarget(mocap.scene, clip, t.scene, c === 'death' || c === 'pickup', c === 'death'); }
    }
  } catch (e) { console.warn('bake failed', t.name, e); }
}
/** Names of the Indian people models for a role (police, mp, staff ...), optionally only women / only men. */
export function castNames(role: CastRole, female?: boolean): string[] {
  return humanTemplates.filter((t) => t.role === role && (female === undefined || !!t.female === female)).map((t) => t.name);
}
export function castRole(name: string): CastRole | null { return humanTemplates.find((t) => t.name === name)?.role ?? null; }
/** Is this person model a woman? (RenderPeople scans and the Indian people models) */
export function isFemaleModel(name: string): boolean {
  const t = humanTemplates.find((x) => x.name === name);
  return t?.female ?? /^rp_(carla|claudia|sophia)$/.test(name);
}

export async function loadHumanModels(base: string) {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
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
  // the Indian people models: police, Parliament security, MPs in kurta / saree, staff, people on the street
  try {
    const list = await (await fetch(`${base}/assets/models/people/people.json`)).json() as { n: string; role: CastRole; f?: number }[];
    await Promise.all(list.map(async (e) => {
      try {
        const g = await loader.loadAsync(`${base}/assets/models/people/${e.n}.glb`);
        g.scene.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh) return;
          const mt = m.material as THREE.MeshStandardMaterial;
          if (mt.map) mt.map.anisotropy = 4;
          if (mt.alphaTest > 0) mt.alphaToCoverage = true;   // hair cards: soft edges with MSAA
        });
        humanTemplates.push({ scene: g.scene, family: 'mx', name: e.n, clips: {}, role: e.role, female: !!e.f, turn: facingTurn(g.scene) });
      } catch (err) { console.warn('person model failed', e.n, err); }
    }));
  } catch (err) { console.warn('people list failed', err); }
  const eric = humanTemplates.find((t) => t.name === 'rp_eric');
  for (const t of humanTemplates) {
    try {
      t.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) fixOpaque(o as THREE.Mesh); });
      if (t.family === 'mx') continue;   // baked on first use (bakeCast)
      if (t.family === 'rp') {
        if (clips.rpWalk) t.clips.walk = retarget(clips.rpWalk, t.scene);
        if (clips.rpIdle) t.clips.idle = retarget(clips.rpIdle, t.scene);
      }
      if (mocap) {   // motion-capture pack (Mixamo rig): run + death for everyone, full set for the player
        // pickup (bend down, stand back up): the second half is how someone knocked down gets back on their feet
        const want: ClipName[] = t.family === 'hik' ? ['walk', 'idle', 'run', 'death', 'pickup'] : ['run', 'death', 'pickup'];
        for (const c of want) { const clip = mocap.clips.get(c === 'pickup' ? 'picking_up' : c); if (clip) t.clips[c] = bakeRetarget(mocap.scene, clip, t.scene, c === 'death' || c === 'pickup', c === 'death'); }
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
function bakeRetarget(srcScene: THREE.Object3D, clip: THREE.AnimationClip, tgtScene: THREE.Object3D, keepHips = false, trim = keepHips): THREE.AnimationClip {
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
  if (keepHips && trim) {   // a death clip may loop back to standing: end it where the body has come to rest on the ground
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
  /** bend down and stand up again (getting up after being knocked over) and the time of its lowest crouch (s) */
  pickup: THREE.AnimationAction | null; pickupLow: number;
  /** template file it was made from (to build the same person again, e.g. in a driver's seat) */
  name: string;
}

/** Names of every loaded person model (one of each is drawn while loading, so none stalls the game later). */
export function humanNames(): string[] { return humanTemplates.map((t) => t.name); }
/** A realistic, animated person (forward = +x, feet at y = 0), or null if none loaded. */
export function humanModel(player = false, name?: string): RealHuman | null {
  if (!humanTemplates.length) return null;
  const named = name ? humanTemplates.filter((t) => t.name === name) : [];
  const pool = named.length ? named : player ? humanTemplates.filter((t) => t.family === 'hik' && t.clips.walk).concat(humanTemplates.filter((t) => t.name === 'rp_eric')).slice(0, 1)
    : humanTemplates.filter((t) => t.family === 'rp' || t.role === 'civil');
  const t = (pool.length ? pool : humanTemplates)[Math.floor(Math.random() * (pool.length || humanTemplates.length))];
  if (t.family === 'mx') bakeCast(t);
  const inner = skClone(t.scene) as THREE.Object3D;
  inner.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (m.isMesh) { m.castShadow = player; m.frustumCulled = false; }
  });
  inner.updateMatrixWorld(true);
  const bb = new THREE.Box3().setFromObject(inner, true);
  const size = bb.getSize(new THREE.Vector3());
  const h = player ? 1.8 : t.family === 'mx' ? (t.female ? 1.52 + Math.random() * 0.14 : 1.63 + Math.random() * 0.17) : 1.58 + Math.random() * 0.24;
  const s = size.y > 0.01 ? h / size.y : 1;
  inner.scale.multiplyScalar(s);
  inner.position.set(0, -bb.min.y * s, 0);
  const root = new THREE.Group();
  const turn = new THREE.Group();
  turn.rotation.y = t.turn ?? TURN[t.family];   // the game uses +x as forward
  turn.add(inner);
  root.add(turn);
  const mixer = new THREE.AnimationMixer(inner);
  const act = (c?: THREE.AnimationClip) => (c ? mixer.clipAction(c) : null);
  const walk = act(t.clips.walk), idle = act(t.clips.idle), run = act(t.clips.run), death = act(t.clips.death);
  for (const a of [walk, idle, run]) if (a) { a.play(); a.time = Math.random() * a.getClip().duration; a.setEffectiveWeight(0); }
  if (death) { death.setLoop(THREE.LoopOnce, 1); death.clampWhenFinished = true; }
  const pickup = act(t.clips.pickup);
  if (pickup) { pickup.setLoop(THREE.LoopOnce, 1); pickup.clampWhenFinished = true; }
  const mocapWalk = t.family === 'hik' && !!mocap;
  if (t.role) root.userData.role = t.role;
  return { root, mixer, walk, idle, run, death, pickup, pickupLow: lowestHips(t.clips.pickup), walkSpeed: mocapWalk ? 1.45 : 1.35, runSpeed: 4.6, name: t.name };
}
/** Time at which a clip's hips are lowest (the deepest crouch of a pick-up). */
function lowestHips(c?: THREE.AnimationClip): number {
  const tr = c?.tracks.find((k) => k.name.endsWith('.position'));
  if (!tr) return 0;
  let lo = 0;
  for (let i = 1; i < tr.times.length; i++) if (tr.values[i * 3 + 1] < tr.values[lo * 3 + 1]) lo = i;
  return tr.times[lo];
}
/** A person's bones by body part ('hips', 'leftarm', 'rightleg', 'head' ...), whatever rig the model uses. */
export function rigBones(root: THREE.Object3D): Map<string, THREE.Object3D> { return boneMap(root, canon); }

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
export type SeatKind = 'car' | 'bike' | 'auto' | 'desk' | 'lap';
/** Where a rider's hands and feet go, in the seat's own frame (x forward, y up from the ground, z right). */
export interface Reach { hands: [THREE.Vector3, THREE.Vector3]; feet: [THREE.Vector3, THREE.Vector3] }
export function seatedHuman(kind: SeatKind, hipY: number, player = false, name?: string, reach?: Reach): THREE.Object3D | null {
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
  // standing pose (for getting in / out of a car: see sitBlend)
  const sitBones = [...new Set(m.values())];
  const q0 = sitBones.map((b) => b.quaternion.clone());
  const hp0 = B('hips')?.getWorldPosition(new THREE.Vector3()) ?? new THREE.Vector3(0, 0.95, 0);
  // +x forward, +y up, +z the person's right
  const bike = kind === 'bike';
  point('spine', 'spine1', V(bike ? 0.35 : -0.12, 1, 0));
  for (const [side, sz] of [['left', -1], ['right', 1]] as const) {
    point(`${side}upleg`, `${side}leg`, bike ? V(0.75, -0.35, sz * 0.22) : V(1, 0.16, sz * 0.08));
    point(`${side}leg`, `${side}foot`, bike ? V(0.05, -1, sz * 0.05) : V(0.8, -0.62, 0));   // feet forward on the pedals, above the floor
    point(`${side}foot`, `${side}toebase`, V(1, -0.15, 0));
    // at a desk: elbows in at the sides, forearms resting on the desk top, hands towards each other
    // 'lap' (a sofa, a chair with no desk): upper arms down by the sides, hands resting on the thighs
    const desk = kind === 'desk', lap = kind === 'lap';
    point(`${side}arm`, `${side}forearm`, bike ? V(0.75, -0.45, sz * 0.28) : desk ? V(0.3, -1, sz * 0.12) : lap ? V(0.18, -1, sz * 0.1) : V(0.55, -0.6, sz * 0.1));
    point(`${side}forearm`, `${side}hand`, bike ? V(1, -0.2, sz * 0.05) : desk ? V(1, 0.02, -sz * 0.32) : lap ? V(1, -0.42, -sz * 0.12) : V(1, 0.18, -sz * 0.18));
  }
  root.updateMatrixWorld(true);
  const hips = B('hips');
  const hp = hips ? hips.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(0, 0.9, 0);
  const holder = new THREE.Group();
  root.position.set(-hp.x, hipY - hp.y, -hp.z);
  holder.add(root);
  holder.userData.shared = true;   // geometry is shared with the people templates: never dispose
  holder.userData.look = hm.name;  // which person this is (someone climbing out keeps their own look)
  if (reach) {
    // hands round the grips (elbows bent, out and down), feet on the pegs (knees forward and a little out)
    holder.updateMatrixWorld(true);
    for (const [i, side, sz] of [[0, 'left', -1], [1, 'right', 1]] as const) {
      const ua = B(`${side}arm`), fa = B(`${side}forearm`), hd = B(`${side}hand`);
      if (ua && fa && hd) { armIK(ua, fa, hd, reach.hands[i], new THREE.Vector3(-0.4, -1, sz * 0.9), 1); holder.updateMatrixWorld(true); }
      const ul = B(`${side}upleg`), lg = B(`${side}leg`), ft = B(`${side}foot`);
      if (ul && lg && ft) { armIK(ul, lg, ft, reach.feet[i], new THREE.Vector3(1, 0.5, sz * 0.4), 1); holder.updateMatrixWorld(true); }
      const toe = B(`${side}toebase`);
      if (ft && toe) point(`${side}foot`, `${side}toebase`, V(1, -0.25, sz * 0.1));
    }
    holder.updateMatrixWorld(true);
  }
  // getting in / out: standing (k 0), sat on the seat edge with the shins down and hands on the knees (k 1),
  // seated (k 2). Bone rotations are blended between them by sitBlend.
  if (!reach) {
    const q1 = sitBones.map((b) => b.quaternion.clone());
    holder.updateMatrixWorld(true);
    for (const [side, sz] of [['left', -1], ['right', 1]] as const) {
      point(`${side}leg`, `${side}foot`, V(0.14, -1, sz * 0.05));
      point(`${side}foot`, `${side}toebase`, V(1, -0.12, 0));
      point(`${side}arm`, `${side}forearm`, V(0.3, -1, sz * 0.22));
      point(`${side}forearm`, `${side}hand`, V(1, -0.45, -sz * 0.08));
    }
    const qE = sitBones.map((b) => b.quaternion.clone());
    sitBones.forEach((b, i) => b.quaternion.copy(q1[i]));
    holder.updateMatrixWorld(true);
    holder.userData.sit = { bones: sitBones, q0, qE, q1, r0: new THREE.Vector3(-hp0.x, 0, -hp0.z), r1: root.position.clone(), k: 2 };
  }
  return holder;
}
/**
 * Pose a seated person (from seatedHuman) between standing (k 0, feet at the holder's y 0, hips over its origin),
 * sitting on the seat edge (k 1) and fully seated (k 2). Used for climbing in and out of cars.
 */
export function sitBlend(holder: THREE.Object3D, k: number) {
  const S = holder.userData.sit as { bones: THREE.Object3D[]; q0: THREE.Quaternion[]; qE: THREE.Quaternion[]; q1: THREE.Quaternion[]; r0: THREE.Vector3; r1: THREE.Vector3; k: number } | undefined;
  if (!S || S.k === k) return;
  S.k = k = Math.max(0, Math.min(2, k));
  const a = k <= 1 ? S.q0 : S.qE, b = k <= 1 ? S.qE : S.q1, u = k <= 1 ? k : k - 1;
  for (let i = 0; i < S.bones.length; i++) S.bones[i].quaternion.slerpQuaternions(a[i], b[i], u);
  // hips drop onto the seat in the first half of the sit (knees bend), then stay
  holder.children[0]?.position.lerpVectors(S.r0, S.r1, Math.min(1, k));
}

/* ================= uniforms: the same real people, dressed for the job ================= */
export type Dress = 'police' | 'zomato' | 'swiggy' | 'rapido' | 'security' | 'staff' | 'mp_white' | 'mp_cream' | 'mp_saffron' | 'mp_suit' | 'mp_jacket';
const DRESS: Record<Dress, { top: number; bottom: number | null; hat: 'cap' | 'helmet' | 'none'; hatCol: number }> = {
  security: { top: 0x1e2638, bottom: 0x1b2131, hat: 'none', hatCol: 0 },        // Parliament security: dark safari suit
  staff: { top: 0xf1f1ee, bottom: 0x1c1c20, hat: 'none', hatCol: 0 },           // white shirt, black trousers
  mp_white: { top: 0xf4f1e8, bottom: 0xf0ece2, hat: 'none', hatCol: 0 },        // white kurta-pyjama
  mp_cream: { top: 0xe9dcc0, bottom: 0xf0ece2, hat: 'none', hatCol: 0 },        // khadi cream
  mp_saffron: { top: 0xe0892e, bottom: 0xf0ece2, hat: 'none', hatCol: 0 },      // saffron kurta / stole
  mp_suit: { top: 0x23272f, bottom: 0x23272f, hat: 'none', hatCol: 0 },         // dark bandhgala / suit
  mp_jacket: { top: 0x4a5160, bottom: 0xf0ece2, hat: 'none', hatCol: 0 },       // grey Nehru jacket over a white kurta
  police: { top: 0xb39a6c, bottom: 0xa48c60, hat: 'cap', hatCol: 0xa88f62 },     // Delhi Police khaki, peaked cap
  zomato: { top: 0xe23744, bottom: 0x24262b, hat: 'helmet', hatCol: 0xe23744 },     // red tee, dark trousers, red helmet
  swiggy: { top: 0xfc8019, bottom: 0x24262b, hat: 'helmet', hatCol: 0xfc8019 },     // orange tee, orange helmet
  rapido: { top: 0xf9c933, bottom: 0x24262b, hat: 'helmet', hatCol: 0xf9c933 },     // yellow tee, yellow helmet
};
/** height map of each texture (0 feet .. 1 top of head), drawn from the model's own triangles, per template mesh */
const heightMaps = new WeakMap<THREE.BufferGeometry, HTMLCanvasElement>();
function heightMap(m: THREE.Mesh, S = 256): HTMLCanvasElement | null {
  const g = m.geometry as THREE.BufferGeometry;
  const hit = heightMaps.get(g);
  if (hit) return hit;
  const pos = g.attributes.position, uv = g.attributes.uv;
  if (!pos || !uv) return null;
  // bind-pose heights in world space (the template stands upright at the origin)
  m.updateMatrixWorld(true);
  const v = new THREE.Vector3(), ys = new Float32Array(pos.count);
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < pos.count; i++) { v.fromBufferAttribute(pos, i).applyMatrix4(m.matrixWorld); ys[i] = v.y; lo = Math.min(lo, v.y); hi = Math.max(hi, v.y); }
  const H = Math.max(1e-4, hi - lo);
  const cv = document.createElement('canvas'); cv.width = cv.height = S;
  const c = cv.getContext('2d', { willReadFrequently: true })!;
  c.fillStyle = '#000'; c.fillRect(0, 0, S, S);
  const idx = g.index ? g.index.array : null, n = idx ? idx.length : pos.count;
  for (let t = 0; t < n; t += 3) {
    const a = idx ? idx[t] : t, b = idx ? idx[t + 1] : t + 1, d = idx ? idx[t + 2] : t + 2;
    const k = Math.round((((ys[a] + ys[b] + ys[d]) / 3 - lo) / H) * 250) + 3;
    c.fillStyle = `rgb(${k},${k},${k})`;
    c.beginPath();
    c.moveTo(uv.getX(a) * S, uv.getY(a) * S); c.lineTo(uv.getX(b) * S, uv.getY(b) * S); c.lineTo(uv.getX(d) * S, uv.getY(d) * S);
    c.closePath(); c.fill(); c.lineWidth = 1.5; c.strokeStyle = c.fillStyle; c.stroke();
  }
  heightMaps.set(g, cv);
  return cv;
}
const dressMats = new Map<string, THREE.Material>();
/** Which pixels of a person's texture are clothes (dress-independent, so worked out once per texture):
    pixel index, brightness 0..1, upper body (1) or legs (0). */
interface DressMask { W: number; H: number; idx: Uint32Array; lum: Float32Array; up: Uint8Array }
const dressMasks = new Map<string, DressMask | null>();
const maskJobs = new Map<string, Generator<void, DressMask | null>>();
function* maskSteps(m: THREE.Mesh, mat: THREE.MeshStandardMaterial): Generator<void, DressMask | null> {
  const img = mat.map?.image as CanvasImageSource & { width: number; height: number } | undefined;
  const hm = heightMap(m);
  if (!img || !hm) return null;
  yield;
  const W = Math.min(1024, img.width), H = Math.min(1024, img.height);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d', { willReadFrequently: true })!;
  c.drawImage(img, 0, 0, W, H);
  const p = c.getImageData(0, 0, W, H).data;
  const hc = hm.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, hm.width, hm.height).data, HS = hm.width;
  const colOf = new Int32Array(W); for (let x = 0; x < W; x++) colOf[x] = Math.floor((x / W) * HS);
  const idx = new Uint32Array(W * H), lum = new Float32Array(W * H), up = new Uint8Array(W * H);
  let n = 0;
  for (let y = 0; y < H; y++) {
    if ((y & 31) === 31) yield;
    const row = Math.floor((y / H) * HS) * HS;
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const hh = hc[(row + colOf[x]) * 4];
      if (hh < 3) continue;                       // not on the body
      const h = (hh - 3) / 250;
      if (h > 0.84 || h < 0.07) continue;         // head / hair, shoes
      const r = p[i], g = p[i + 1], b = p[i + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      const skin = r > 70 && g > 35 && b > 18 && r > g && g >= b * 0.85 && r - b > 28 && mx - mn > 22 && r - g < 90;
      if (skin && (h > 0.62 || h < 0.5)) continue;  // hands, arms, face kept (shirt band can't be mistaken for skin much)
      idx[n] = i; lum[n] = (0.3 * r + 0.59 * g + 0.11 * b) / 255; up[n] = h >= 0.5 ? 1 : 0; n++;
    }
  }
  return { W, H, idx: idx.slice(0, n), lum: lum.slice(0, n), up: up.slice(0, n) };
}
function dressMask(m: THREE.Mesh, mat: THREE.MeshStandardMaterial): DressMask | null {
  const known = dressMasks.get(mat.uuid);
  if (known !== undefined) return known;
  const job = maskJobs.get(mat.uuid) ?? maskSteps(m, mat);
  let st = job.next(); while (!st.done) st = job.next();
  maskJobs.delete(mat.uuid); dressMasks.set(mat.uuid, st.value);
  return st.value;
}
/** Work out the clothes masks of every loaded person model in the background, `budgetMs` a frame (so the first
    uniformed driver or guard of each model costs a few ms instead of ~50 ms). True when all are done. */
let maskQueue: [THREE.Mesh, THREE.MeshStandardMaterial][] | null = null;
export function prepareDressMasks(budgetMs: number): boolean {
  if (!maskQueue) {
    maskQueue = [];
    for (const t of humanTemplates) if (t.family !== 'mx') t.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      for (const mat of (Array.isArray(m.material) ? m.material : [m.material]) as THREE.MeshStandardMaterial[]) if (mat.map) maskQueue!.push([m, mat]);
    });
  }
  const t0 = performance.now();
  while (maskQueue.length && performance.now() - t0 < budgetMs) {
    const [m, mat] = maskQueue[0];
    if (dressMasks.has(mat.uuid)) { maskQueue.shift(); continue; }
    let job = maskJobs.get(mat.uuid);
    if (!job) maskJobs.set(mat.uuid, job = maskSteps(m, mat));
    const st = job.next();
    if (st.done) { maskJobs.delete(mat.uuid); dressMasks.set(mat.uuid, st.value); maskQueue.shift(); }
  }
  return !maskQueue.length;
}
/** Recolour the clothes in a person's texture (skin, hair and shoes kept): shirt (and trousers) in the uniform colour. */
function dressMaterial(m: THREE.Mesh, mat: THREE.MeshStandardMaterial, d: Dress): THREE.Material {
  const key = mat.uuid + d;
  const hit = dressMats.get(key);
  if (hit) return hit;
  const img = mat.map?.image as CanvasImageSource & { width: number; height: number } | undefined;
  const mk = img ? dressMask(m, mat) : null;
  if (!img || !mk) { const c = mat.clone(); c.color.setHex(DRESS[d].top); dressMats.set(key, c); return c; }
  const { W, H } = mk;
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d', { willReadFrequently: true })!;
  c.drawImage(img, 0, 0, W, H);
  const px = c.getImageData(0, 0, W, H), p = px.data;
  const D = DRESS[d], top = new THREE.Color(D.top), bot = D.bottom !== null ? new THREE.Color(D.bottom) : null;
  const brand = d === 'zomato' || d === 'swiggy' || d === 'rapido';
  const T = [top.r, top.g, top.b].map((x) => Math.pow(x, 1 / 2.2) * 255), B = bot ? [bot.r, bot.g, bot.b].map((x) => Math.pow(x, 1 / 2.2) * 255) : null;
  const { idx, lum, up } = mk;
  for (let q = 0; q < idx.length; q++) {
    const C = up[q] ? T : B;
    if (!C) continue;
    const l = lum[q], i = idx[q];
    const k = brand ? clamp(0.62 + l * 0.5, 0.55, 1.0) : clamp(0.55 + l * 0.9, 0.45, 1.25);
    p[i] = Math.min(255, C[0] * k); p[i + 1] = Math.min(255, C[1] * k); p[i + 2] = Math.min(255, C[2] * k);
  }
  c.putImageData(px, 0, 0);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.flipY = false;
  tex.anisotropy = mat.map!.anisotropy; tex.wrapS = mat.map!.wrapS; tex.wrapT = mat.map!.wrapT;
  const out = mat.clone(); out.map = tex;
  dressMats.set(key, out);
  return out;
}
/** Dress a person (walking or seated copy of a template) in a uniform. */
export function dressHuman(root: THREE.Object3D, d: Dress) {
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    const src = (m.userData.srcMesh as THREE.Mesh | undefined) ?? m;
    if (Array.isArray(m.material)) m.material = m.material.map((x) => dressMaterial(src, x as THREE.MeshStandardMaterial, d));
    else m.material = dressMaterial(src, m.material as THREE.MeshStandardMaterial, d);
  });
}
const hatGeo = {
  crown: new THREE.CylinderGeometry(0.115, 0.1, 0.075, 16), band: new THREE.CylinderGeometry(0.104, 0.104, 0.03, 16),
  brim: (() => { const g = new THREE.CylinderGeometry(0.1, 0.1, 0.012, 16, 1, false, -Math.PI / 2, Math.PI); g.scale(0.85, 1, 1.05); return g; })(),
  shell: new THREE.SphereGeometry(0.145, 18, 10, 0, Math.PI * 2, 0, Math.PI * 0.55), visor: new THREE.SphereGeometry(0.148, 12, 6, -0.9, 1.8, Math.PI * 0.32, Math.PI * 0.22),
};
const hatMats = new Map<number, THREE.MeshStandardMaterial>();
const hatMat = (c: number, rough = 0.55, metal = 0.05) => { let m = hatMats.get(c); if (!m) hatMats.set(c, m = new THREE.MeshStandardMaterial({ color: c, roughness: rough, metalness: metal })); return m; };
const helmetMats = new Map<string, THREE.MeshStandardMaterial>();
/** Brand helmet: glossy shell in the brand colour, the brand name round both sides (sphere u = around, v = down). */
function helmetMat(d: Dress): THREE.MeshStandardMaterial {
  let m = helmetMats.get(d);
  if (m) return m;
  const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 256;
  const g = cv.getContext('2d')!, col = '#' + DRESS[d].hatCol.toString(16).padStart(6, '0');
  g.fillStyle = col; g.fillRect(0, 0, 1024, 256);
  const name = d === 'zomato' ? 'zomato' : d === 'swiggy' ? 'Swiggy' : 'rapido';
  g.fillStyle = d === 'rapido' ? '#111111' : '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = `${d === 'zomato' ? 'italic 900' : '900'} 64px "Segoe UI", Arial, sans-serif`;
  for (const u of [0.25, 0.75]) g.fillText(name, u * 1024, 256 * 0.66);
  // a thin dark band round the lower edge, like a real helmet's trim
  g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(0, 238, 1024, 18);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  m = new THREE.MeshStandardMaterial({ map: t, roughness: 0.3, metalness: 0.1 });
  helmetMats.set(d, m);
  return m;
}
/** A peaked police cap (khaki, red band, black peak, badge) or a rider's helmet in the brand colour. Origin = top of the head. */
export function makeHat(d: Dress): THREE.Group {
  const D = DRESS[d], g = new THREE.Group();
  if (D.hat === 'none') { /* bare-headed */ }
  else if (D.hat === 'cap') {
    const crown = new THREE.Mesh(hatGeo.crown, hatMat(D.hatCol, 0.8)); crown.position.y = -0.005;
    const band = new THREE.Mesh(hatGeo.band, hatMat(0x8c1c1c, 0.7)); band.position.y = -0.035;
    const brim = new THREE.Mesh(hatGeo.brim, hatMat(0x111111, 0.3, 0.2)); brim.position.set(0.06, -0.05, 0); brim.rotation.z = -0.2;
    const badge = new THREE.Mesh(new THREE.CircleGeometry(0.018, 10), hatMat(0xd4af37, 0.3, 0.8)); badge.position.set(0.114, -0.02, 0); badge.rotation.y = Math.PI / 2;
    g.add(crown, band, brim, badge);
  } else {
    const shell = new THREE.Mesh(hatGeo.shell, d === 'zomato' || d === 'swiggy' || d === 'rapido' ? helmetMat(d) : hatMat(D.hatCol, 0.35, 0.1)); shell.position.y = -0.1; shell.scale.set(1.08, 1, 0.98);
    const visor = new THREE.Mesh(hatGeo.visor, hatMat(0x15181c, 0.1, 0.3)); visor.position.y = -0.1; visor.rotation.y = Math.PI; visor.scale.set(1.1, 1, 1);   // sphere phi 0 is -x: turn it to face forward (+x)
    g.add(shell, visor);
  }
  g.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.userData.shared = true; o.castShadow = false; } });
  return g;
}
const backMats = new Map<string, THREE.MeshStandardMaterial>();
const backGeo = new THREE.PlaneGeometry(0.3, 0.1);
/** The brand name printed across the back of a delivery / bike-taxi rider's tee (fixed to the spine bone, so it
 *  moves with the body). `root` is a seated rider holder. */
export function addBackPrint(root: THREE.Object3D, d: Dress) {
  if (d !== 'zomato' && d !== 'swiggy' && d !== 'rapido') return;
  let spine: THREE.Object3D | null = null, neck: THREE.Object3D | null = null;
  root.traverse((o) => {
    if (!(o as THREE.Bone).isBone) return;
    const n = canon(o.name);
    if (n === 'spine2' || (!spine && n === 'spine1')) spine = o;
    if (n === 'neck') neck = o;
  });
  if (!spine || !neck) return;
  let m = backMats.get(d);
  if (!m) {
    const cv = document.createElement('canvas'); cv.width = 512; cv.height = 170;
    const g = cv.getContext('2d')!;
    g.fillStyle = d === 'rapido' ? '#111111' : '#ffffff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `${d === 'zomato' ? 'italic 900' : '900'} 108px "Segoe UI", Arial, sans-serif`;
    g.fillText(d === 'swiggy' ? 'Swiggy' : d, 256, 90);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
    m = new THREE.MeshStandardMaterial({ map: t, transparent: true, alphaTest: 0.3, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -2 });
    backMats.set(d, m);
  }
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const sp = (spine as THREE.Object3D).getWorldPosition(new THREE.Vector3()).applyMatrix4(inv);
  const nk = (neck as THREE.Object3D).getWorldPosition(new THREE.Vector3()).applyMatrix4(inv);
  const up = nk.clone().sub(sp).normalize();
  const back = new THREE.Vector3(-1, 0, 0).projectOnPlane(up).normalize();
  const right = new THREE.Vector3().crossVectors(up, back);
  const p = new THREE.Mesh(backGeo, m);
  p.matrix.makeBasis(right, up, back).setPosition(sp.clone().addScaledVector(up, 0.06).addScaledVector(back, 0.135));
  p.matrix.decompose(p.position, p.quaternion, p.scale);
  p.userData.shared = true;
  root.add(p);
  (spine as THREE.Object3D).attach(p);
}
/** The head bone of a person's skeleton (the hat sits on top of it). */
export function headBone(root: THREE.Object3D): THREE.Object3D | null {
  let best: THREE.Object3D | null = null;
  root.traverse((o) => { if (!best && (o as THREE.Bone).isBone && /head$|_head$|^head/i.test(o.name.replace(/_\d+$/, '')) && !/end|top|nub/i.test(o.name)) best = o; });
  return best;
}

/* ================= people seated in rows (a chamber full of members) ================= */
export interface SeatPart { geo: THREE.BufferGeometry; far: THREE.BufferGeometry; src: THREE.Mesh; mat: THREE.MeshStandardMaterial }
const seatBakes = new Map<string, SeatPart[]>();
/** The RenderPeople names that can be used for crowds (each a different person). */
export function crowdNames(): string[] { return humanTemplates.filter((t) => t.family === 'rp').map((t) => t.name); }
/** A real person (template `name`) posed sitting at a desk, baked once into plain static meshes (+x forward,
    hips at hipY, feet on the floor), so hundreds can be drawn as instances. `far`: a ~12% triangle copy for
    seats away from the camera. Materials are dressed per call. */
export function seatedParts(name: string, dress: Dress | null, hipY = 0.58): { geo: THREE.BufferGeometry; far: THREE.BufferGeometry; mat: THREE.Material }[] {
  let parts = seatBakes.get(name);
  if (!parts) {
    parts = [];
    const h = seatedHuman('desk', hipY, false, name);
    if (h) {
      h.updateMatrixWorld(true);
      const v = new THREE.Vector3();
      h.traverse((o) => {
        const m = o as THREE.SkinnedMesh;
        if (!m.isMesh) return;
        const g0 = m.geometry, pa = g0.attributes.position, n = pa.count, pos = new Float32Array(n * 3);
        for (let i = 0; i < n; i++) {
          v.fromBufferAttribute(pa, i);
          if (m.isSkinnedMesh) m.applyBoneTransform(i, v);
          v.applyMatrix4(m.matrixWorld);
          pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z;
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        if (g0.attributes.uv) g.setAttribute('uv', g0.attributes.uv);
        if (g0.index) g.setIndex(g0.index);
        g.computeVertexNormals(); g.computeBoundingSphere();
        let far = g;
        if (MeshoptSimplifier.supported && g.index) {
          const idx = new Uint32Array(g.index.array), tris = idx.length / 3;
          const [cut] = MeshoptSimplifier.simplify(idx, pos, 3, Math.max(120, Math.floor(tris * 0.07)) * 3, 0.06, []);
          if (cut.length >= 3) { far = g.clone(); far.setIndex(new THREE.BufferAttribute(cut, 1)); far.computeVertexNormals(); }
        }
        const src = (m.userData.srcMesh as THREE.Mesh | undefined) ?? m;
        parts!.push({ geo: g, far, src, mat: (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial });
      });
    }
    seatBakes.set(name, parts);
  }
  return parts.map((p) => ({ geo: p.geo, far: p.far, mat: dress ? dressMaterial(p.src, p.mat, dress) : p.mat }));
}
