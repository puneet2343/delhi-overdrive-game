/**
 * Indian dress for the real people models: kurta-pyjama, Nehru jacket over a kurta, bandhgala, sari with blouse and
 * pallu, salwar-kurta, a security safari suit, office shirt and trousers. Also Indian skin tones and black / grey /
 * white hair, so five scanned people become hundreds of different-looking members.
 *
 * How: every texel of a person's texture is traced back to the body part it covers (from the skeleton weights of
 * the triangle it sits on: head, neck, torso, hips, upper arm, forearm, hand, thigh, calf, foot), with its height,
 * how far forward and how far to the side it is on the body. Each outfit then says what every part wears. Cloth
 * keeps the folds and shading of the original scan (a blurred brightness), only the colour changes.
 */
import * as THREE from 'three';
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';
import { humanModel, seatedHuman, isFemaleModel, castNames, type RealHuman } from './models';

export type Garment = 'kurta' | 'jacket' | 'bandhgala' | 'sari' | 'salwar' | 'safari' | 'staff';
/** main: kurta / sari / suit colour; second: pyjama / jacket / blouse / trousers; skin 0 = as scanned, 1..3 = light..dark */
export interface Outfit { g: Garment; main: number; second: number; skin: number; hair: number }
export const outfitKey = (o: Outfit) => `${o.g}.${o.main.toString(16)}.${o.second.toString(16)}.${o.skin}.${o.hair.toString(16)}`;
export const isFemale = (name: string) => isFemaleModel(name);

const pick = <T,>(a: T[], r = Math.random) => a[Math.floor(r() * a.length)];
const KURTA = [0xf6f3ea, 0xf6f3ea, 0xf6f3ea, 0xeee4cc, 0xe6d6b2, 0xdde6ee, 0xe9e1d3];
const JACKET = [0x4a5160, 0x6e5c40, 0x34453a, 0x7c2d2d, 0x8f805f, 0x2c3654, 0x5b4b6b, 0xa9884f];
const SUIT = [0x1f232b, 0x2a2f38, 0x3a3226, 0x23283a, 0xe9e2cf];
const SARI = [0xc2185b, 0xd39a2a, 0x1f7a5a, 0x7b1fa2, 0xc2491d, 0x1d5fa8, 0xf3ecd9, 0x9e1b32, 0x2e7d32, 0xd0577f, 0x5b6b2f, 0x0f6d75];
const SALWAR = [0x7e57c2, 0x26a69a, 0xef6c00, 0xd81b60, 0x5d4037, 0x3949ab];
const HAIR_M = [0x120f0d, 0x120f0d, 0x1b1512, 0x3a3532, 0x6a6662, 0xb9b4ac, 0xd8d4cc];
const HAIR_F = [0x120f0d, 0x120f0d, 0x1b1512, 0x2a1f1a, 0x5a5550];

/** A Member of Parliament's clothes for this person. */
export function mpOutfit(name: string, r = Math.random): Outfit {
  const skin = 1 + Math.floor(r() * 3);
  if (isFemale(name)) {
    const sari = r() < 0.78;
    return sari ? { g: 'sari', main: pick(SARI, r), second: pick([0xd4a537, 0x8b1a1a, 0x1b2a4a, 0xf3ecd9, 0x2e5d3a], r), skin, hair: pick(HAIR_F, r) }
      : { g: 'salwar', main: pick(SALWAR, r), second: pick([0xf3ecd9, 0xe8dcc0, 0x2a2a2a], r), skin, hair: pick(HAIR_F, r) };
  }
  const k = r(), hair = pick(HAIR_M, r);
  if (k < 0.42) return { g: 'kurta', main: pick(KURTA, r), second: 0xf6f3ea, skin, hair };
  if (k < 0.5) return { g: 'kurta', main: pick([0xd9852f, 0xd9cbb0, 0xc8d6c0, 0xcfd9e6], r), second: 0xf6f3ea, skin, hair };
  if (k < 0.82) return { g: 'jacket', main: pick(KURTA, r), second: pick(JACKET, r), skin, hair };
  return { g: 'bandhgala', main: pick(SUIT, r), second: 0, skin, hair };
}
/* ---------------- casting: which real person, in which clothes ---------------- */
/** A person to build: the model, and the clothes painted on it (null = as the model was made: a real saree,
    a real police uniform, a real suit). */
export interface Look { name: string; o: Outfit | null }
/** A Member of Parliament: women in their own real sarees; men in real kurta / pathani models (kurta, Nehru
    jacket or bandhgala colours painted over the real cloth), some in a dark suit, some older with grey hair. */
export function mpLook(r = Math.random, female?: boolean): Look {
  const fem = female ?? r() < 0.3;
  const sarees = castNames('mp', true);
  if (fem && sarees.length) return { name: pick(sarees, r), o: null };
  // no sunglasses, hoodies or teenagers on the benches; the suited (sunglasses) model is security only
  const kurtas = castNames('mp', false), plain = castNames('civil', false).filter((n) => !/teen|hood|sung|m_cas/.test(n));   // m_cas wears dark glasses
  const k = r(), hair = -1;   // their own hair (painted grey looked like cotton wool on the scanned hair)
  if (k < 0.6 && kurtas.length) {
    const name = pick(kurtas, r), o = mpOutfit(name, r);
    return { name, o: { ...o, g: o.g === 'bandhgala' ? 'jacket' : o.g, skin: 0, hair } };
  }
  if (k < 0.8 && plain.length) return { name: pick(plain, r), o: { g: 'bandhgala', main: pick(SUIT, r), second: pick([0x1d1d21, 0x2a2f38], r), skin: 0, hair } };
  if (plain.length) { const o = mpOutfit('m', r); return { name: pick(plain, r), o: { ...o, g: o.g === 'sari' || o.g === 'salwar' ? 'kurta' : o.g, skin: 0, hair } }; }
  return { name: pick(kurtas.length ? kurtas : sarees, r), o: null };
}
/** Secretariat staff / officials: men in a white shirt and dark trousers (or a dark bandhgala), women as they are. */
export function staffLook(r = Math.random, official = false): Look {
  const women = castNames('staff', true), men = castNames('civil', false).filter((n) => !/teen|hood|sung|m_cas/.test(n));
  if (!official && women.length && r() < 0.3) return { name: pick(women, r), o: null };
  if (!men.length) return { name: pick(women, r), o: null };
  const o = staffOutfit(r);
  return { name: pick(men, r), o: official ? { ...o, g: 'bandhgala', main: pick([0x23283a, 0x2a2f38, 0x1f232b], r), skin: 0, hair: -1 } : { ...o, main: pick([0xf2f2ef, 0xdfe7f0, 0xf2efe6, 0xcfd8e4], r), skin: 0, hair: -1 } };
}
/** Parliament Security Service / PSOs: the real dark-suited officer model. */
export function securityLook(r = Math.random): Look {
  const s = castNames('security');
  return s.length ? { name: pick(s, r), o: null } : { name: '', o: SECURITY };
}
/** Delhi Police: a real khaki-uniformed constable / sub-inspector (men and women), sometimes a senior officer. */
export function policeLook(r = Math.random): Look {
  const p = castNames('police'), o = castNames('officer');
  return { name: o.length && r() < 0.15 ? pick(o, r) : pick(p.length ? p : o, r), o: null };
}
/** Visitors, journalists, camera crews: everyday Indian clothes, as the models were made. */
export function civilLook(r = Math.random, female?: boolean): Look {
  const pool = female === undefined ? [...castNames('civil'), ...castNames('staff', true)] : female ? [...castNames('civil', true), ...castNames('staff', true), ...castNames('mp', true)] : castNames('civil', false);
  return { name: pick(pool, r), o: null };
}

export const SECURITY: Outfit = { g: 'safari', main: 0x1f2738, second: 0x1f2738, skin: 2, hair: 0x120f0d };
export const staffOutfit = (r = Math.random): Outfit => ({ g: 'staff', main: 0xf2f2ef, second: 0x1d1d21, skin: 1 + Math.floor(r() * 3), hair: 0x120f0d });

/* ---------------- body map of a texture ---------------- */
const HEAD = 1, NECK = 2, TORSO = 3, HIP = 4, UARM = 5, LARM = 6, HAND = 7, THIGH = 8, CALF = 9, FOOT = 10;
function boneRegion(name: string): number {
  const n = name.toLowerCase().replace(/_\d+$/, '').replace(/^mixamorig:?/, '');
  if (/head|jaw|eye|mouth|lid|brow/.test(n)) return HEAD;
  if (/neck/.test(n)) return NECK;
  if (/upperarm|^(left|right)arm$/.test(n)) return UARM;
  if (/lowerarm|forearm/.test(n)) return LARM;
  if (/hand|thumb|index|middle|ring|pinky/.test(n)) return HAND;
  if (/upperleg|thigh|upleg/.test(n)) return THIGH;
  if (/lowerleg|calf|_leg|^(left|right)leg$/.test(n)) return CALF;
  if (/foot|ball|toe/.test(n)) return FOOT;
  if (/spine|shoulder|clavicle|chest/.test(n)) return TORSO;
  if (/hip|pelvis|root/.test(n)) return HIP;
  return 0;
}
interface BodyMap {
  S: number; reg: Uint8Array; h: Float32Array; fx: Float32Array; lz: Float32Array;
  headFx: number; torsoFx: number; midZ: number; eyeH: number;
}
const bodyMaps = new WeakMap<THREE.BufferGeometry, BodyMap>();
/** Rasterise the mesh's triangles into texture space (no blending): part, height, forward, side for every texel. */
function bodyMap(mesh: THREE.SkinnedMesh, root: THREE.Object3D, S = 512): BodyMap | null {
  const g = mesh.geometry as THREE.BufferGeometry;
  const hit = bodyMaps.get(g);
  if (hit) return hit;
  const pos = g.attributes.position, uv = g.attributes.uv, si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
  if (!pos || !uv || !si || !sw || !mesh.skeleton) return null;
  const boneReg = mesh.skeleton.bones.map((b) => boneRegion(b.name));
  root.updateMatrixWorld(true);
  const M = new THREE.Matrix4().copy(root.matrixWorld).invert().multiply(mesh.matrixWorld);
  const n = pos.count, vr = new Uint8Array(n), vy = new Float32Array(n), vx = new Float32Array(n), vz = new Float32Array(n);
  const v = new THREE.Vector3();
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < n; i++) {
    let best = 0, bw = -1;
    for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k); if (w > bw) { bw = w; best = si.getComponent(i, k); } }
    vr[i] = boneReg[best] ?? 0;
    v.fromBufferAttribute(pos, i).applyMatrix4(M);
    vx[i] = v.x; vy[i] = v.y; vz[i] = v.z;
    lo = Math.min(lo, v.y); hi = Math.max(hi, v.y);
  }
  const H = Math.max(1e-3, hi - lo);
  const acc = (r: number, a: Float32Array) => { let s = 0, c = 0; for (let i = 0; i < n; i++) if (vr[i] === r) { s += a[i]; c++; } return c ? s / c / H : 0; };
  const headFx = acc(HEAD, vx), torsoFx = acc(TORSO, vx), midZ = acc(TORSO, vz);
  const reg = new Uint8Array(S * S), h = new Float32Array(S * S), fx = new Float32Array(S * S), lz = new Float32Array(S * S);
  const idx = g.index ? g.index.array : null, tn = idx ? idx.length : n;
  for (let t = 0; t < tn; t += 3) {
    const a = idx ? idx[t] : t, b = idx ? idx[t + 1] : t + 1, c = idx ? idx[t + 2] : t + 2;
    const ax = uv.getX(a) * S, ay = uv.getY(a) * S, bx = uv.getX(b) * S, by = uv.getY(b) * S, cx = uv.getX(c) * S, cy = uv.getY(c) * S;
    // the triangle's part: majority of its corners (first corner on a tie)
    const ra = vr[a], rb = vr[b], rc = vr[c], r = rb === rc ? rb : ra;
    const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(den) < 1e-9) continue;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(S - 1, Math.ceil(Math.max(ax, bx, cx)));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by, cy))), y1 = Math.min(S - 1, Math.ceil(Math.max(ay, by, cy)));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5;
      const w1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / den, w2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / den, w3 = 1 - w1 - w2;
      if (w1 < -0.02 || w2 < -0.02 || w3 < -0.02) continue;
      const i = y * S + x;
      reg[i] = r;
      h[i] = ((w1 * vy[a] + w2 * vy[b] + w3 * vy[c]) - lo) / H;
      fx[i] = (w1 * vx[a] + w2 * vx[b] + w3 * vx[c]) / H;
      lz[i] = (w1 * vz[a] + w2 * vz[b] + w3 * vz[c]) / H;
    }
  }
  // grow every island by a few texels so texture filtering at the seams never picks up an unmapped texel
  for (let pass = 0; pass < (S > 512 ? 5 : 3); pass++) {
    const r0 = reg.slice();
    for (let y = 1; y < S - 1; y++) for (let x = 1; x < S - 1; x++) {
      const i = y * S + x;
      if (r0[i]) continue;
      for (const j of [i - 1, i + 1, i - S, i + S]) if (r0[j]) { reg[i] = r0[j]; h[i] = h[j]; fx[i] = fx[j]; lz[i] = lz[j]; break; }
    }
  }
  let eyeH = 0.93, ec = 0, es = 0;   // eye level: the highest front-facing skin-free head texels are brows; use head part's mid-front
  for (let i = 0; i < n; i++) if (vr[i] === HEAD && vx[i] / H > headFx + 0.02) { es += (vy[i] - lo) / H; ec++; }
  if (ec) eyeH = es / ec;
  const bm: BodyMap = { S, reg, h, fx, lz, headFx, torsoFx, midZ, eyeH };
  bodyMaps.set(g, bm);
  return bm;
}

/* ---------------- painting a texture for an outfit ---------------- */
const SKIN_T = [[0, 0, 0], [201, 150, 115], [172, 121, 88], [140, 94, 66]];
const rgb = (c: number) => [((c >> 16) & 255), ((c >> 8) & 255), (c & 255)];
const GOLD = rgb(0xd4a537);
type Paint = number[] | 'skin' | 'keep';
const outfitMats = new Map<string, THREE.MeshStandardMaterial>();

function paintFor(o: Outfit, reg: number, h: number, front: boolean, side: number, fx: number, bm: BodyMap): Paint {
  const main = rgb(o.main), sec = rgb(o.second);
  switch (o.g) {
    case 'kurta': case 'salwar':
      if (reg === TORSO || reg === HIP || reg === UARM || reg === LARM) return main;
      if (reg === THIGH) return h > 0.36 ? main : sec;              // kurta to just above the knee
      if (reg === CALF) return sec;                                 // pyjama / salwar
      if (reg === FOOT) return o.g === 'salwar' ? 'skin' : rgb(0x4a2f1d);
      return 'keep';
    case 'jacket':
      if ((reg === TORSO || reg === HIP) && h > 0.46) {
        if (front && Math.abs(side) < 0.006 && h < 0.8 && (h * 55) % 1 < 0.28) return GOLD;   // buttons
        return sec;
      }
      if (reg === TORSO || reg === HIP || reg === UARM || reg === LARM) return main;
      if (reg === THIGH) return h > 0.36 ? main : rgb(0xf6f3ea);
      if (reg === CALF) return rgb(0xf6f3ea);
      if (reg === FOOT) return rgb(0x2a1d14);
      return 'keep';
    case 'bandhgala':
      if (reg === TORSO && front && Math.abs(side) < 0.006 && h > 0.5 && h < 0.82 && (h * 50) % 1 < 0.26) return GOLD;
      if (reg === TORSO || reg === HIP || reg === UARM || reg === LARM || reg === THIGH || reg === CALF) return main;
      if (reg === FOOT) return rgb(0x111111);
      return 'keep';
    case 'sari': {
      // the pallu: a band from the left shoulder across the chest to the right hip, and down the back on the left
      const t = Math.max(0, Math.min(1, (0.82 - h) / 0.27)), lineZ = -0.11 + t * 0.21;
      const d = Math.abs(side - lineZ);
      const pallu = reg === TORSO && ((front && h > 0.52 && d < 0.06) || (!front && side < -0.01 && h > 0.5));
      if (pallu) return d > 0.05 && front ? GOLD : main;
      if (reg === TORSO) return h > 0.58 ? sec : 'skin';            // blouse, then the bare midriff
      if (reg === UARM) return h > 0.77 ? sec : 'skin';             // short blouse sleeves
      if (reg === LARM) return 'skin';
      if (reg === HIP || reg === THIGH) return main;
      if (reg === CALF) return h < 0.075 ? GOLD : main;             // zari border at the hem
      if (reg === FOOT) return 'skin';
      return 'keep';
    }
    case 'safari':
      if (reg === TORSO && front && Math.abs(side) < 0.005 && h > 0.5 && h < 0.8 && (h * 45) % 1 < 0.25) return rgb(0x0c0f16);
      if (reg >= TORSO && reg <= LARM) return main;
      if (reg === THIGH || reg === CALF) return sec;
      if (reg === FOOT) return rgb(0x0e0e0e);
      return 'keep';
    case 'staff':
      if (reg === TORSO || reg === UARM || reg === LARM) return main;
      if (reg === HIP || reg === THIGH || reg === CALF) return sec;
      if (reg === FOOT) return rgb(0x0e0e0e);
      return 'keep';
  }
  void fx; void bm;
  return 'keep';
}

/* Painting an outfit takes ~100 ms: it is done in slices of a few ms per frame after the material is handed out
   (the person wears the model's own clothes for the first moments, far from the player while the game loads). */
const paintJobs: Generator<void, void, void>[] = [];
let pumping = false;
function pumpPaint() {
  const t0 = performance.now();
  while (paintJobs.length && performance.now() - t0 < 6) if (paintJobs[0].next().done) paintJobs.shift();
  if (paintJobs.length) requestAnimationFrame(pumpPaint); else pumping = false;
}
/** Paint every outfit still waiting, now (tests and screenshots). */
export function finishOutfits() { for (const j of paintJobs.splice(0)) for (const _ of j) { /* run to the end */ } }
if (typeof window !== 'undefined') (window as unknown as { __finishOutfits?: () => void }).__finishOutfits = finishOutfits;

function outfitMaterial(mesh: THREE.SkinnedMesh, root: THREE.Object3D, base: THREE.MeshStandardMaterial, o: Outfit): THREE.MeshStandardMaterial {
  const key = base.uuid + outfitKey(o);
  const hit = outfitMats.get(key);
  if (hit) return hit;
  const img = base.map?.image as (CanvasImageSource & { width: number; height: number }) | undefined;
  if (!img || !mesh.geometry.attributes.uv || !mesh.skeleton) { outfitMats.set(key, base); return base; }
  const out = base.clone();
  outfitMats.set(key, out);
  root.updateMatrixWorld(true);
  paintJobs.push(paintOutfit(mesh, root, base, o, img, out));
  if (!pumping) { pumping = true; requestAnimationFrame(pumpPaint); }
  return out;
}

function* paintOutfit(mesh: THREE.SkinnedMesh, root: THREE.Object3D, base: THREE.MeshStandardMaterial, o: Outfit,
  img: CanvasImageSource & { width: number; height: number }, out: THREE.MeshStandardMaterial): Generator<void, void, void> {
  // the Indian people models pack the whole body in one atlas: map it finely, or small islands get missed
  const bm = bodyMap(mesh, root, img.width >= 1024 ? 1024 : 512);
  if (!bm) return;
  yield;
  const W = Math.min(1024, img.width), H = Math.min(1024, img.height);
  const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const c = cv.getContext('2d', { willReadFrequently: true })!;
  c.drawImage(img, 0, 0, W, H);
  const px = c.getImageData(0, 0, W, H), p = px.data;
  // a blurred copy: the shading of the folds without the prints and logos of the original clothes
  const bc = document.createElement('canvas'); bc.width = W; bc.height = H;
  const b2 = bc.getContext('2d', { willReadFrequently: true })!;
  b2.filter = `blur(${Math.max(1.5, W / 220)}px)`; b2.drawImage(img, 0, 0, W, H);
  const bl = b2.getImageData(0, 0, W, H).data;
  const S = bm.S, at = (x: number, y: number) => Math.min(S - 1, Math.floor((y / H) * S)) * S + Math.min(S - 1, Math.floor((x / W) * S));
  const isSkin = (r: number, g: number, b: number) => {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    return r > 60 && g > 30 && b > 15 && r > g && g >= b * 0.8 && r - b > 22 && mx - mn > 18 && r - g < 95;
  };
  // pass 1: averages (cloth brightness per part, face skin, scalp hair)
  const cs = new Float64Array(16), cn = new Float64Array(16);
  let sk = 0, skn = 0; const hr = [0, 0, 0]; let hn = 0;
  for (let y = 0; y < H; y += 2) for (let x = 0; x < W; x += 2) {
    const j = at(x, y), r = bm.reg[j];
    if (!r) continue;
    const i = (y * W + x) * 4, L = (0.3 * bl[i] + 0.59 * bl[i + 1] + 0.11 * bl[i + 2]) / 255;
    cs[r] += L; cn[r]++;
    if ((r === HEAD || r === NECK) && isSkin(p[i], p[i + 1], p[i + 2])) { sk += L; skn++; }
    if (r === HEAD && bm.h[j] > bm.eyeH + 0.035 && !isSkin(p[i], p[i + 1], p[i + 2])) { hr[0] += p[i]; hr[1] += p[i + 1]; hr[2] += p[i + 2]; hn++; }
  }
  const mean = (r: number) => (cn[r] ? cs[r] / cn[r] : 0.5);
  const skinMean = skn ? sk / skn : 0.55;
  const hairMean = hn ? hr.map((x) => x / hn) : [40, 30, 25];
  const tone = SKIN_T[o.skin], hair = rgb(o.hair);
  const toSkin = (i: number, L: number) => {
    if (!o.skin) return;
    const k = Math.max(0.55, Math.min(1.3, L / skinMean));
    p[i] = Math.min(255, tone[0] * k); p[i + 1] = Math.min(255, tone[1] * k); p[i + 2] = Math.min(255, tone[2] * k);
  };
  yield;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (x === 0 && (y & 31) === 31) yield;
    const j = at(x, y), r = bm.reg[j];
    if (!r) continue;
    const i = (y * W + x) * 4, R = p[i], G = p[i + 1], B = p[i + 2];
    const L = (0.3 * bl[i] + 0.59 * bl[i + 1] + 0.11 * bl[i + 2]) / 255, Lsharp = (0.3 * R + 0.59 * G + 0.11 * B) / 255;
    const h = bm.h[j], front = bm.fx[j] > (r === HEAD ? bm.headFx : bm.torsoFx), side = bm.lz[j] - bm.midZ;
    const skin = isSkin(R, G, B);
    const hairy = Math.abs(R - hairMean[0]) + Math.abs(G - hairMean[1]) + Math.abs(B - hairMean[2]) < 70 && !skin;
    // hair: the scalp, and long hair hanging down the back of the neck and shoulders
    const back = bm.fx[j] < bm.torsoFx - 0.025 && Math.abs(side) < 0.075;
    if ((r === HEAD && !skin && (h > bm.eyeH + 0.03 || !front)) || ((r === NECK || r === TORSO) && back && h > 0.68 && hairy)) {
      if (o.hair >= 0 && hn) {
        const k = Math.max(0.5, Math.min(1.6, (Lsharp + 0.08) / ((0.3 * hairMean[0] + 0.59 * hairMean[1] + 0.11 * hairMean[2]) / 255 + 0.08)));
        p[i] = Math.min(255, hair[0] * k + 6); p[i + 1] = Math.min(255, hair[1] * k + 5); p[i + 2] = Math.min(255, hair[2] * k + 4);
      }
      continue;
    }
    const paint = r === NECK && !skin ? paintFor(o, TORSO, h, front, side, bm.fx[j], bm) : paintFor(o, r, h, front, side, bm.fx[j], bm);
    if (paint === 'keep') { if (skin) toSkin(i, Lsharp); continue; }
    if (paint === 'skin') { toSkin(i, skin ? Lsharp : skinMean * Math.max(0.8, Math.min(1.12, 1 + (L - mean(r)) * 0.7))); continue; }
    const k = Math.max(0.6, Math.min(1.14, 0.97 + (L - mean(r)) * 1.15 + (Lsharp - L) * 0.25));
    p[i] = Math.min(255, paint[0] * k); p[i + 1] = Math.min(255, paint[1] * k); p[i + 2] = Math.min(255, paint[2] * k);
  }
  c.putImageData(px, 0, 0);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.flipY = false;
  tex.anisotropy = base.map!.anisotropy; tex.wrapS = base.map!.wrapS; tex.wrapT = base.map!.wrapT;
  out.map = tex;
}

/** Dress a walking / standing / seated person (root = the model root, forward +x). */
export function wearOutfit(root: THREE.Object3D, o: Outfit | null) {
  if (!o) return;
  root.updateMatrixWorld(true);
  root.traverse((x) => {
    const m = x as THREE.SkinnedMesh;
    if (!m.isSkinnedMesh) return;
    m.material = outfitMaterial(m, root, (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial, o);
  });
}

const boneBy = (root: THREE.Object3D, re: RegExp) => {
  let b: THREE.Object3D | null = null;
  root.traverse((o) => { if (!b && (o as THREE.Bone).isBone && re.test(o.name.replace(/_\d+$/, ''))) b = o; });
  return b as THREE.Object3D | null;
};
export const hipBone = (root: THREE.Object3D) => boneBy(root, /(^|_|:)hips?$/i);
export const headBoneOf = (root: THREE.Object3D) => boneBy(root, /(^|_|:)head$/i);
/** Scale a person so the hips-to-head distance is L (all copies of a member then match exactly). */
export function sizeTo(real: RealHuman, L: number) {
  real.root.updateMatrixWorld(true);
  const a = hipBone(real.root), b = headBoneOf(real.root);
  if (!a || !b) return;
  const d = a.getWorldPosition(new THREE.Vector3()).distanceTo(b.getWorldPosition(new THREE.Vector3()));
  if (d > 0.05) real.root.scale.multiplyScalar(L / d);
}

interface Bake { geo: THREE.BufferGeometry; mid: THREE.BufferGeometry; far: THREE.BufferGeometry; src: THREE.SkinnedMesh; root: THREE.Object3D; mat: THREE.MeshStandardMaterial }
const bakes = new Map<string, Bake[]>();
/** A member seated at a desk (+x forward, hips at hipY over the seat, hips-to-head L), baked into static meshes
    for instancing, with a light copy (~7% of the triangles) for seats away from the camera. */
export function seatedBake(name: string, o: Outfit | null, L: number, hipY = 0.6, kind: 'desk' | 'lap' = 'desk'): { geo: THREE.BufferGeometry; mid: THREE.BufferGeometry; far: THREE.BufferGeometry; mat: THREE.Material }[] {
  const key = name + '|' + L.toFixed(3) + (kind === 'lap' ? '|lap' : '');
  let parts = bakes.get(key);
  if (!parts) {
    parts = [];
    const holder = seatedHuman(kind, hipY, false, name);
    const root = holder?.children[0];
    if (holder && root) {
      holder.updateMatrixWorld(true);
      const hb = hipBone(root), hd = headBoneOf(root);
      if (hb && hd) {
        const d = hb.getWorldPosition(new THREE.Vector3()).distanceTo(hd.getWorldPosition(new THREE.Vector3()));
        if (d > 0.05) root.scale.multiplyScalar(L / d);
        holder.updateMatrixWorld(true);
        const hp = hb.getWorldPosition(new THREE.Vector3());
        root.position.x -= hp.x; root.position.y += hipY - hp.y; root.position.z -= hp.z;
        holder.updateMatrixWorld(true);
      }
      const v = new THREE.Vector3();
      holder.traverse((x) => {
        const m = x as THREE.SkinnedMesh;
        if (!m.isMesh) return;
        const g0 = m.geometry, pa = g0.attributes.position, n = pa.count, pos = new Float32Array(n * 3);
        // a saree's skirt, or long legs, reach forward through the desk front: below the desk top, keep them behind it
        const saree = true;   // at a desk and on a sofa (the coffee table) alike
        for (let i = 0; i < n; i++) {
          v.fromBufferAttribute(pa, i);
          if (m.isSkinnedMesh) m.applyBoneTransform(i, v);
          v.applyMatrix4(m.matrixWorld);
          if (saree && v.y < hipY + 0.2 && v.x > 0.48) v.x = 0.48 + (v.x - 0.48) * 0.15;
          pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z;
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        if (g0.attributes.uv) g.setAttribute('uv', g0.attributes.uv);
        if (g0.index) g.setIndex(g0.index);
        g.computeVertexNormals(); g.computeBoundingSphere();
        let far = g, mid = g;
        if (MeshoptSimplifier.supported && g.index) {
          const idx = new Uint32Array(g.index.array), tris = idx.length / 3;
          // the scanned people are split at every texture seam, where the careful simplifier stops early (saris at
          // 4-13k triangles). The light copy, only for members well away from the camera, may then collapse across
          // the seams ('Permissive'). The texture coordinates are weighed in, so the face keeps its eyes (without,
          // the eye area folded into the brows and lashes and distant members looked to wear dark glasses).
          const uv = g.attributes.uv, uvA = uv ? new Float32Array(uv.count * 2) : null;
          if (uv && uvA) for (let i = 0; i < uv.count; i++) { uvA[i * 2] = uv.getX(i); uvA[i * 2 + 1] = uv.getY(i); }
          const W = [0.5, 0.5];
          const lod = (ratio: number, err: number, rough: boolean) => {
            const target = Math.max(120, Math.floor(tris * ratio)) * 3;
            const run = (perm: boolean) => uvA ? MeshoptSimplifier.simplifyWithAttributes(idx, pos, 3, uvA, 2, W, null, target, err, perm ? ['Prune', 'Permissive'] : ['Prune'])[0]
              : MeshoptSimplifier.simplify(idx, pos, 3, target, err, perm ? ['Prune', 'Permissive'] : ['Prune'])[0];
            let cut = run(false);
            if (rough && cut.length > target * 1.6) cut = run(true);
            if (cut.length < 3) return g;
            const out = g.clone(); out.setIndex(new THREE.BufferAttribute(cut, 1)); out.computeVertexNormals();
            return out;
          };
          far = lod(0.07, 0.06, true);
          mid = lod(0.3, 0.04, false);
        }
        parts!.push({ geo: g, mid, far, src: m, root, mat: (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial });
      });
    }
    bakes.set(key, parts);
  }
  return parts.map((p) => ({ geo: p.geo, mid: p.mid, far: p.far, mat: p.src.isSkinnedMesh && o ? seatedLife(outfitMaterial(p.src, p.root, p.mat, o), hipY) : seatedOwn(p.mat, hipY) }));
}

/** Seated people's clock (seconds): the House and the rooms set it every frame. */
export const seatedClock = { value: 0 };
const ownSeated = new Map<string, THREE.Material>();
const seatedOwn = (m: THREE.Material, hipY: number) => {
  const k = m.uuid + '|' + hipY;
  let c = ownSeated.get(k);
  if (!c) { c = seatedLife(m.clone(), hipY); ownSeated.set(k, c); }
  return c;
};
/**
 * Life for the baked seated people (one shape per look, many copies): the body above the hips breathes and shifts a
 * little: leans in and back, sways, turns the shoulders now and then. Each copy runs on its own clock (from where it
 * sits), so no two move together. Hands stay on the desk (the motion fades out to nothing at the hips).
 */
function seatedLife<M extends THREE.Material>(m: M, hipY: number): M {
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (sh, r) => {
    prev?.call(m, sh, r);
    sh.uniforms.uSeatT = seatedClock;
    sh.vertexShader = 'uniform float uSeatT;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
      {
        float ph = instanceMatrix[3].x * 1.731 + instanceMatrix[3].z * 2.417;
        float t = uSeatT;
        float pv = ${(hipY + 0.08).toFixed(3)};
        float h = clamp((transformed.y - pv) / 0.75, 0.0, 1.0);
        float k = h * h * (3.0 - 2.0 * h);
        // lean in / back (slow, now and then a longer lean), side sway, shoulder turn, breathing
        float lean = sin(t * 0.31 + ph) * 0.045 + sin(t * 0.083 + ph * 2.3) * 0.05 + sin(t * 1.7 + ph * 0.7) * 0.004;
        float side = sin(t * 0.23 + ph * 1.9) * 0.03 + sin(t * 0.61 + ph * 0.4) * 0.008;
        float turn = sin(t * 0.17 + ph * 3.1) * 0.09 * smoothstep(0.35, 0.9, h);
        float br = 1.0 + sin(t * 1.55 + ph * 1.3) * 0.012 * k * (1.0 - h);
        float dy = transformed.y - pv;
        transformed.x = transformed.x * br + dy * sin(lean * k);
        transformed.z = transformed.z + dy * sin(side * k);
        transformed.y = pv + dy * cos(lean * k);
        float c = cos(turn), s = sin(turn);
        transformed.xz = vec2(c * transformed.x - s * transformed.z, s * transformed.x + c * transformed.z);
      }
      #endif`);
  };
  const key = m.customProgramCacheKey?.bind(m);
  m.customProgramCacheKey = () => (key ? key() : '') + '|seat' + hipY.toFixed(2);
  return m;
}

/** The draped part of a sari for a standing / walking woman: a pleated skirt from the waist to the ankles with a
    zari border at the hem (the legs inside stay free to walk). Hung on the body, not a bone, so it sways little. */
export function sariDrape(o: Outfit, height: number): THREE.Mesh {
  const top = height * 0.6, seg = 28;
  const g = new THREE.CylinderGeometry(0.15, 0.23, top, seg, 6, true);
  const pos = g.attributes.position, col = new Float32Array(pos.count * 3), c = new THREE.Color(o.main), gold = new THREE.Color(0xd4a537);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), a = Math.atan2(z, x), t = (y + top / 2) / top;
    // pleats at the front, gathered at the waist
    const pleat = 1 + Math.max(0, Math.cos(a)) * 0.06 * Math.sin(a * 22) * (1 - t);
    pos.setXYZ(i, x * pleat, y, z * pleat);
    const k = t < 0.07 ? gold : c, sh = 0.88 + 0.12 * Math.sin(a * 22);
    col[i * 3] = k.r * sh; col[i * 3 + 1] = k.g * sh; col[i * 3 + 2] = k.b * sh;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75, side: THREE.DoubleSide }));
  m.position.y = top / 2 + 0.04;
  return m;
}

/** for the test tools: the seated bakes and the members' looks */
if (typeof window !== 'undefined') (window as unknown as { __seatTest?: object }).__seatTest = { seatedBake, mpLook };
