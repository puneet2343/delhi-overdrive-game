/**
 * One House of Parliament (Lok Sabha or Rajya Sabha) at work.
 * - Sittings on a 5-minute cycle: members arrive, the House sits, rises and empties.
 * - Seated members are real people in Indian dress, posed at their desks and drawn as instances (24 nearest
 *   in full detail, the rest a light copy).
 * - Members you can see come in through the doors, walk round the well and up the aisles, step along their row,
 *   turn and sit down; when the House rises they get up and walk out. Seats only fill or empty by themselves
 *   where you are not looking.
 * - A member rises to speak (a real sit-to-stand: lean forward, push up, straighten), talks with their hands,
 *   and sits back down; the screens show who has the floor.
 * - The Speaker / Chairman in the chair, officials at the Table, marshals by the dais.
 */
import * as THREE from 'three';
import { Human } from './people';
import { seatedHuman, humanModel, findArms, armIK, rigBones, castNames, type ArmRig } from './models';
import { seatedBake, wearOutfit, sizeTo, isFemale, sariDrape, mpLook, staffLook, securityLook, type Outfit } from './attire';
import type { Estate } from './parliament';
import { pointInPoly } from './util';

type Chamber = Estate['chambers'][number];
interface Variant { name: string; o: Outfit | null; L: number; near: THREE.InstancedMesh[]; mid: THREE.InstancedMesh[]; far: THREE.InstancedMesh[] }
type Mode = 'walk' | 'turn' | 'sit' | 'rise' | 'speak';
interface Actor {
  hu: Human; v: number; seat: number; mode: Mode; k: number; t: number; dur: number;
  path: THREE.Vector3[]; pi: number; speed: number; out: boolean; orator: boolean; rig: ArmRig | null;
  bones: { b: THREE.Object3D; q: THREE.Quaternion }[]; spine: THREE.Object3D | null; hip: THREE.Object3D | null; drape: THREE.Mesh | null;
}

const MEMBERS_M = ['Shri A. K. Verma', 'Shri Gurdeep Singh', 'Dr. Farhan Siddiqui', 'Shri Ramesh Yadav', 'Shri Tenzing Bhutia', 'Shri Joseph Kurian',
  'Shri Biswajit Das', 'Dr. Prakash Rawat', 'Shri Venkatesh Reddy', 'Shri Harish Chandra Joshi', 'Shri Mohd. Iqbal Ansari', 'Shri Lalduhoma Pachuau'];
const MEMBERS_F = ['Smt. Meenakshi Rao', 'Smt. Lalitha Nair', 'Smt. Kavita Deshmukh', 'Smt. Anjali Thakur', 'Dr. Supriya Banerjee', 'Smt. Harpreet Kaur'];
const ITEMS = ['Question Hour', 'Zero Hour', 'Discussion on the Union Budget', 'Calling Attention', 'Legislative Business', 'Matters under Rule 377', 'Motion of Thanks on the President\'s Address'];
export const SESSION = 300;   // one sitting (s): arrive 0-50, sit 50-230, rise 230-270, empty 270-300
const ease = (k: number) => { const x = Math.max(0, Math.min(1, k)); return x * x * (3 - 2 * x); };
const V = new THREE.Vector3(), V2 = new THREE.Vector3(), Q = new THREE.Quaternion(), Q2 = new THREE.Quaternion(), M4 = new THREE.Matrix4();
const seatPoses = new Map<string, Map<string, THREE.Quaternion>>();
/** bone rotations of this person sitting at a desk (the same pose the seated copies were baked in) */
function seatPose(name: string) {
  let m = seatPoses.get(name);
  if (!m) {
    m = new Map();
    seatedHuman('desk', 0.6, false, name)?.traverse((o) => { if ((o as THREE.Bone).isBone) m!.set(o.name, o.quaternion.clone()); });
    seatPoses.set(name, m);
  }
  return m;
}

export class House {
  group = new THREE.Group();
  variants: Variant[] = [];
  seatVar: number[]; occ: boolean[]; present = 0; item: string;
  actors: Actor[] = [];
  marshals: Human[] = [];
  cx: number; cz: number; shown = false; fillT2 = 0;
  speaker = '';
  private order: number[];
  private lodT = 0; private fillT = 0; private spawnT = 0; private nextOrator = 8; private screenT = 0;
  private screen: { cv: HTMLCanvasElement; tex: THREE.CanvasTexture } | null = null;
  private entries: { p: THREE.Vector3; ang: number; virtual: boolean }[] = [];

  constructor(public c: Chamber, parent: THREE.Object3D) {
    const N = c.seats.length;
    this.seatVar = new Array(N).fill(0); this.occ = new Array(N).fill(false);
    this.order = c.seats.map((_, i) => i).sort(() => Math.random() - 0.5);
    this.item = ITEMS[Math.floor(Math.random() * ITEMS.length)];
    this.cx = c.room.reduce((a, p) => a + p[0], 0) / c.room.length; this.cz = c.room.reduce((a, p) => a + p[1], 0) / c.room.length;
    parent.add(this.group);
  }

  build() {
    const c = this.c;
    if (!castNames('mp').length) return;
    // 18 members' looks: women in their own sarees, men in kurta / Nehru jacket / bandhgala over real Indian models
    const NV = 18;
    for (let i = 0; i < NV; i++) {
      const { name, o } = mpLook(Math.random, i % 3 === 0), L = (isFemale(name) ? 0.56 : 0.6) * [0.96, 1, 1.04][Math.floor(Math.random() * 3)];   // three builds: the seated bakes are shared
      this.variants.push({ name, o, L, near: [], mid: [], far: [] });
    }
    this.seatVar = c.seats.map(() => Math.floor(Math.random() * NV));
    this.variants.forEach((v, vi) => {
      const cap = Math.max(4, this.seatVar.filter((x) => x === vi).length + 4);
      for (const part of seatedBake(v.name, v.o, v.L)) {
        for (const tier of ['near', 'mid', 'far'] as const) {
          const im = new THREE.InstancedMesh(part[tier === 'near' ? 'geo' : tier], part.mat, tier === 'far' ? cap : Math.min(cap, tier === 'near' ? 40 : 60));
          im.count = 0; im.frustumCulled = false; im.castShadow = false; im.receiveShadow = false;
          v[tier].push(im); this.group.add(im);
        }
      }
    });
    const face = -Math.atan2(c.nz, c.nx);
    // the presiding officer in the chair
    const spLook = mpLook(Math.random, Math.random() < 0.3);
    if (spLook.o) spLook.o = { ...spLook.o, g: 'jacket', main: 0xf6f3ea, second: 0x3d4352 };   // white kurta, grey Nehru jacket
    const sp = seatedHuman('desk', 0.6, false, spLook.name);
    if (sp) {
      wearOutfit(sp.children[0], spLook.o);
      sp.position.set(c.M[0] + c.nx * 1.9, 1.15, c.M[1] + c.nz * 1.9); sp.rotation.y = face; this.group.add(sp);
      this.speaker = (c.kind === 'lok' ? 'Speaker' : 'Chairman');
    }
    // officials of the Secretariat at the Table, with their chairs
    const chairMat = new THREE.MeshStandardMaterial({ color: 0x3b2716, roughness: 0.7 });
    for (const s of [-2.4, 0, 2.4]) {
      const lk = staffLook(Math.random, s === 0);   // the Secretary-General in a bandhgala, two officers either side
      const o = seatedHuman('desk', 0.6, false, lk.name);
      if (!o) continue;
      wearOutfit(o.children[0], lk.o);
      const x = c.M[0] + c.nx * 4.75 + c.ux * s, z = c.M[1] + c.nz * 4.75 + c.uz * s;
      o.position.set(x, 0.1, z); o.rotation.y = face; this.group.add(o);
      const chair = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), chairMat);
      chair.position.set(x - c.nx * 0.08, 0.35, z - c.nz * 0.08); chair.rotation.y = face; this.group.add(chair);
    }
    // marshals either side of the dais, standing
    for (const s of [-1, 1]) {
      const sl = securityLook();
      Human.nextModel = sl.name || null;
      const m = new Human();
      if (m.real) { wearOutfit(m.real.root, sl.o); m.dress = 'security'; }
      m.group.position.set(c.M[0] + c.nx * 3.2 + c.ux * s * 6.8, 0.1, c.M[1] + c.nz * 3.2 + c.uz * s * 6.8);
      m.group.rotation.y = face + s * 0.25;
      this.group.add(m.group); this.marshals.push(m);
    }
    // live screens on the wall either side of the chair
    const cv = document.createElement('canvas'); cv.width = 512; cv.height = 288;
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const scrMat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
    for (const s of [-1, 1]) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(4.8, 2.7), scrMat);
      m.position.set(c.M[0] + c.ux * s * 10 + c.nx * 0.6, 6.2, c.M[1] + c.uz * s * 10 + c.nz * 0.6);
      m.rotation.y = Math.atan2(c.nx, c.nz);
      this.group.add(m);
    }
    this.screen = { cv, tex };
    // where members come in: the doors in the chamber walls on the well side; else the gaps beside the dais
    for (const d of c.doors) {
      const dx = this.cx - d[0], dz = this.cz - d[1], l = Math.hypot(dx, dz) || 1;
      const p = new THREE.Vector3(d[0] + (dx / l) * 1.2, 0.1, d[1] + (dz / l) * 1.2);
      const r = Math.hypot(p.x - c.S[0], p.z - c.S[1]);
      if (r > c.r0 + 1 && Math.abs(this.rel(Math.atan2(p.z - c.S[1], p.x - c.S[0]))) < c.amax + 0.1) continue;   // behind the benches
      this.entries.push({ p, ang: Math.atan2(p.z - c.S[1], p.x - c.S[0]), virtual: false });
    }
    if (!this.entries.length) for (const s of [-1, 1]) {
      const a = c.base + s * (c.amax + 0.32);
      this.entries.push({ p: this.polar(a, c.r0 - 1.25), ang: a, virtual: true });
    }
    this.fill(this.phase(0).occ, true);
    this.drawScreen(0);
  }

  /* ---------------- the sitting ---------------- */
  phase(t: number): { occ: number; sitting: boolean; arriving: boolean; leaving: boolean; label: string } {
    const s = (t + (this.c.kind === 'lok' ? 0 : 140)) % SESSION;
    if (s < 50) return { occ: 0.3 + (s / 50) * 0.6, sitting: false, arriving: true, leaving: false, label: 'Members arriving · the House will sit shortly' };
    if (s < 230) return { occ: 0.9, sitting: true, arriving: false, leaving: false, label: 'In session' };
    if (s < 270) return { occ: 0.9 - ((s - 230) / 40) * 0.6, sitting: false, arriving: false, leaving: true, label: 'The House stands adjourned' };
    return { occ: 0.3, sitting: false, arriving: false, leaving: false, label: 'Adjourned · next sitting soon' };
  }
  private busy(i: number) { return this.actors.some((a) => a.seat === i); }
  /** Fill / empty seats towards `frac` where the camera can't see (or all at once). */
  fill(frac: number, all: boolean, cam?: THREE.Vector3, dir?: THREE.Vector3) {
    const c = this.c, N = this.order.length;
    const want = Math.round(N * frac);
    let have = this.occ.reduce((a, b) => a + (b ? 1 : 0), 0) + this.actors.filter((a) => !a.out).length;
    const unseen = (i: number) => {
      if (all || !cam || !dir) return true;
      const e = c.seats[i].m.elements, dx = e[12] - cam.x, dz = e[14] - cam.z, d = Math.hypot(dx, dz) || 1;
      return (dx * dir.x + dz * dir.z) / d < 0.25;
    };
    let changes = all ? Infinity : 3;
    const start = Math.floor(Math.random() * N);
    for (let k = 0; k < N && changes > 0 && have !== want; k++) {
      const i = this.order[(start + k) % N];
      if (this.busy(i) || !unseen(i)) continue;
      const front = c.seats[i].row < 2;   // ministers and party leaders: first in, last out
      if (have < want && !this.occ[i]) { if (!front && have < want * 0.5 && Math.random() < 0.3) continue; this.occ[i] = true; have++; changes--; }
      else if (have > want && this.occ[i]) { if (front && Math.random() < 0.8) continue; this.occ[i] = false; have--; changes--; }
    }
    this.present = this.occ.reduce((a, b) => a + (b ? 1 : 0), 0);
    this.lodT = 0;
  }

  /** The 16 nearest seats get the full person, the next 72 the medium copy, the rest the light one. */
  private updateLod(cam: THREE.Vector3) {
    const c = this.c, list: { i: number; d: number }[] = [];
    c.seats.forEach((s, i) => { if (this.occ[i]) list.push({ i, d: Math.hypot(s.m.elements[12] - cam.x, s.m.elements[14] - cam.z) }); });
    list.sort((a, b) => a.d - b.d);
    const tiers = ['near', 'mid', 'far'] as const, room = [16, 72, Infinity];
    const N = tiers.map(() => new Array(this.variants.length).fill(0)), all = [0, 0, 0];
    const off = M4.makeTranslation(-0.02, 0, 0), m = new THREE.Matrix4();
    for (const { i } of list) {
      const v = this.seatVar[i], vv = this.variants[v];
      let t = 0;
      while (t < 2 && (all[t] >= room[t] || N[t][v] >= (vv[tiers[t]][0]?.instanceMatrix.count ?? 0))) t++;
      m.multiplyMatrices(c.seats[i].m, off);
      const n = N[t][v]++; all[t]++;
      for (const im of vv[tiers[t]]) if (n < im.instanceMatrix.count) im.setMatrixAt(n, m);
    }
    this.variants.forEach((v, vi) => tiers.forEach((tier, t) => {
      for (const im of v[tier]) { im.count = Math.min(N[t][vi], im.instanceMatrix.count); im.instanceMatrix.needsUpdate = true; }
    }));
  }
  hide() {
    this.group.visible = false;   // the chair, the Table's officials and the marshals too (not drawn through the walls)
    if (!this.shown) return;
    this.shown = false;
    for (const v of this.variants) for (const im of [...v.near, ...v.mid, ...v.far]) im.count = 0;
    for (const a of this.actors) this.dropActor(a, true);
    this.actors = [];
  }

  /* ---------------- geometry of the benches ---------------- */
  private rel(a: number) { let d = a - this.c.base; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; }
  private polar(a: number, r: number) { return new THREE.Vector3(this.c.S[0] + Math.cos(a) * r, 0.1, this.c.S[1] + Math.sin(a) * r); }
  /** floor height at distance r from the chair: the tiers, with a short climb at each step */
  floorY(r: number) {
    const c = this.c, f = (r - c.r0 + c.dr / 2) / c.dr;
    if (f < 0) return 0.1;
    const j = Math.min(c.rows - 1, Math.floor(f)), fr = f - j;
    return 0.1 + 0.32 * (j + (j < c.rows - 1 ? ease((fr - 0.8) / 0.2) : 0));
  }
  /** the aisle (gap in the seats) of row j nearest angle a */
  private gap(j: number, a: number) {
    const c = this.c, r = c.r0 + j * c.dr, n = Math.floor((2 * c.amax * r) / 0.78);
    let best = a, bd = Infinity;
    for (let k = 4; k <= n; k += 9) {
      const g = c.base - c.amax + (2 * c.amax * k) / n, d = Math.abs(this.rel(g) - this.rel(a));
      if (d < bd) { bd = d; best = g; }
    }
    return best;
  }
  private arc(out: THREE.Vector3[], r: number, a0: number, a1: number) {
    const d = this.rel(a1) - this.rel(a0), n = Math.max(1, Math.ceil(Math.abs(d * r) / 0.7));
    for (let k = 1; k <= n; k++) out.push(this.polar(a0 + (d * k) / n, r));
  }
  /** door -> round the well -> up the aisles -> along the row -> the spot in front of the seat */
  private pathTo(seat: number, entry: { p: THREE.Vector3; ang: number }) {
    const c = this.c, s = c.seats[seat], row = s.row, e = s.m.elements;
    const as = Math.atan2(e[14] - c.S[1], e[12] - c.S[0]);
    const pts: THREE.Vector3[] = [entry.p.clone()];
    const rw = c.r0 - 1.25;
    const a0 = c.base + Math.max(-(c.amax + 0.32), Math.min(c.amax + 0.32, this.rel(entry.ang)));
    pts.push(this.polar(a0, rw));
    let a = this.gap(0, as);
    this.arc(pts, rw, a0, a);
    for (let j = 0; j <= row; j++) {
      const w = c.r0 + j * c.dr + 0.46;
      pts.push(this.polar(a, c.r0 + j * c.dr), this.polar(a, w));   // through the gap in row j onto the walkway behind it
      const next = j < row ? this.gap(j + 1, as) : as;
      this.arc(pts, w, a, next);
      a = next;
    }
    const r = c.r0 + row * c.dr;
    pts.push(this.polar(as, r - 0.12));   // in front of the chair
    return pts;
  }

  /* ---------------- people who move ---------------- */
  private makeActor(v: number, seat: number): Actor | null {
    const vv = this.variants[v];
    Human.nextModel = vv.name;   // built as this person straight away (not a random one first, then swapped)
    const hu = new Human();
    if (!hu.real) return null;
    if (hu.real.name !== vv.name) {
      const r = humanModel(false, vv.name);
      if (!r) return null;
      hu.body.remove(hu.real.root); hu.real = r; hu.body.add(r.root);
    }
    sizeTo(hu.real, vv.L);
    wearOutfit(hu.real.root, vv.o);
    const pose = seatPose(vv.name), bones: Actor['bones'] = [];
    let spine: THREE.Object3D | null = null, hip: THREE.Object3D | null = null;
    hu.real.root.traverse((o) => {
      if (!(o as THREE.Bone).isBone) return;
      const q = pose.get(o.name); if (q) bones.push({ b: o, q });
      const n = o.name.replace(/_\d+$/, '');
      if (!spine && /spine_01$/.test(n)) spine = o;
      if (!hip && /(^|_)hip$/.test(n)) hip = o;
    });
    if (!spine || !hip) { const rb = rigBones(hu.real.root); spine = spine ?? rb.get('spine') ?? null; hip = hip ?? rb.get('hips') ?? null; }
    let drape: THREE.Mesh | null = null;
    if (vv.o?.g === 'sari') {   // the skirt of a painted sari, hung at the waist (real saree models have their own)
      hu.real.root.updateMatrixWorld(true);
      const hy = hip ? (hip as THREE.Object3D).getWorldPosition(new THREE.Vector3()).y - hu.real.root.getWorldPosition(new THREE.Vector3()).y : 0.9;
      drape = sariDrape(vv.o, hy / 0.6 * 1.1);
      hu.body.add(drape);
    }
    this.group.add(hu.group);
    return { hu, v, seat, mode: 'walk', k: 1, t: 0, dur: 0, path: [], pi: 0, speed: 1.05 + Math.random() * 0.3, out: false, orator: false, rig: findArms(hu.real.root), bones, spine, hip, drape };
  }
  private dropActor(a: Actor, silent = false) {
    this.group.remove(a.hu.group);
    if (!silent && !a.out && a.mode !== 'walk') { this.occ[a.seat] = true; this.seatVar[a.seat] = a.v; }
    this.lodT = 0;
  }
  /** place an actor at its seat (group at the seat base, facing the chair) */
  private atSeat(a: Actor) {
    const e = this.c.seats[a.seat].m;
    e.decompose(a.hu.group.position, a.hu.group.quaternion, V);
  }
  /** idle animation, then blend every bone towards the seated pose; hips carried between the seat and standing */
  private posture(a: Actor, dt: number, k: number) {
    const r = a.hu.real!;
    if (a.drape) a.drape.visible = k > 0.97;   // seated: the drape is folded on the seat (hidden by the desk)
    r.walk?.setEffectiveWeight(0); r.run?.setEffectiveWeight(0); r.idle?.setEffectiveWeight(1);
    r.mixer?.update(dt);
    const e = ease(k);
    if (e < 1) for (const { b, q } of a.bones) { Q.copy(b.quaternion); b.quaternion.copy(q).slerp(Q, e); }
    // lean the trunk forward over the feet while rising / sitting (peaks half way)
    const lean = Math.sin(Math.PI * Math.min(1, e * 1.1)) * 0.55;
    if (a.spine && lean > 0.01) {
      a.hu.group.updateMatrixWorld(true);
      const par = a.spine.parent!;
      par.getWorldQuaternion(Q2);
      const axis = V2.set(0, 0, 1).applyQuaternion(a.hu.group.quaternion);        // the person's side axis
      Q.setFromAxisAngle(axis, -lean);
      const local = Q2.clone().invert().multiply(Q).multiply(Q2);
      a.spine.quaternion.premultiply(local);
    }
    // hips: exactly over the seat when sitting, over the feet in front of the chair when standing
    a.hu.body.position.set(0, 0, 0);
    if (a.hip && e < 1) {
      a.hu.group.updateMatrixWorld(true);
      a.hip.getWorldPosition(V); a.hu.group.worldToLocal(V);
      const sx = -0.02 - V.x, sy = 0.6 - V.y;
      a.hu.body.position.set(sx + (0.12 - sx) * e, sy * (1 - e), -V.z * (1 - e));
    } else a.hu.body.position.set(0.12, 0, 0);
  }
  private gesture(a: Actor) {
    const r = a.rig, hu = a.hu;
    if (!r) return;
    hu.group.updateMatrixWorld(true);
    const W = (b: THREE.Object3D) => b.getWorldPosition(new THREE.Vector3());
    const fwd = new THREE.Vector3(1, 0, 0).applyQuaternion(hu.group.quaternion), right = new THREE.Vector3(0, 0, 1).applyQuaternion(hu.group.quaternion), up = new THREE.Vector3(0, 1, 0);
    const t = a.t, k = Math.min(1, t / 0.8);
    // speaking: the right hand rises, opens out and comes back on the rhythm of the speech; now and then both hands
    const s1 = Math.sin(t * 2.1) * 0.5 + Math.sin(t * 0.73 + 1) * 0.5, s2 = Math.sin(t * 1.3 + 2), both = Math.sin(t * 0.31) > 0.55;
    // a woman in a real saree: smaller, lower gestures (the pallu is skinned to the arm and would tear)
    const vv = this.variants[a.v], soft = !!vv && !vv.o && isFemale(vv.name);
    const tgt = soft
      ? W(r.ua).addScaledVector(fwd, 0.22 + s1 * 0.05).addScaledVector(up, -0.36 + Math.max(0, s1) * 0.1).addScaledVector(right, 0.06 + s2 * 0.04)
      : W(r.ua).addScaledVector(fwd, 0.36 + s1 * 0.08).addScaledVector(up, -0.14 + Math.max(0, s1) * 0.24).addScaledVector(right, 0.12 + s2 * 0.1);
    armIK(r.ua, r.fa, r.hand, tgt, up.clone().negate().addScaledVector(right, 0.8), k);
    if (r.lua && r.lfa && r.lhand) {
      const lt = both && !soft ? W(r.lua).addScaledVector(fwd, 0.34 - s1 * 0.05).addScaledVector(up, -0.16 + Math.max(0, -s1) * 0.2).addScaledVector(right, -0.12)
        : W(r.lua).addScaledVector(fwd, 0.26).addScaledVector(up, -0.34).addScaledVector(right, 0.04);   // the notes held at the waist
      armIK(r.lua, r.lfa, r.lhand, lt, up.clone().negate().addScaledVector(right, -0.8), k);
    }
  }
  /** a member comes in (from a door you may be watching) and walks to an empty seat */
  private walkIn(cam: THREE.Vector3, dir: THREE.Vector3) {
    const free = this.c.seats.map((_, i) => i).filter((i) => !this.occ[i] && !this.busy(i));
    if (!free.length) return;
    const seat = free[Math.floor(Math.random() * free.length)];
    const ent = this.entries[Math.floor(Math.random() * this.entries.length)];
    if (ent.virtual) {   // no real door: only appear out of view
      const dx = ent.p.x - cam.x, dz = ent.p.z - cam.z, d = Math.hypot(dx, dz) || 1;
      if ((dx * dir.x + dz * dir.z) / d > 0.2) return;
    }
    const a = this.makeActor(Math.floor(Math.random() * this.variants.length), seat);
    if (!a) return;
    a.path = this.pathTo(seat, ent); a.pi = 1;
    a.hu.group.position.copy(a.path[0]);
    this.actors.push(a);
  }
  /** a seated member gets up and leaves */
  private walkOut() {
    const occ = this.c.seats.map((_, i) => i).filter((i) => this.occ[i] && !this.busy(i));
    if (!occ.length) return;
    const seat = occ[Math.floor(Math.random() * occ.length)];
    const a = this.makeActor(this.seatVar[seat], seat);
    if (!a) return;
    this.occ[seat] = false; this.lodT = 0;
    a.out = true; a.mode = 'rise'; a.k = 0;
    const ent = this.entries[Math.floor(Math.random() * this.entries.length)];
    a.path = this.pathTo(seat, ent).reverse(); a.pi = 1;
    this.atSeat(a); this.posture(a, 0, 0);
    this.actors.push(a);
  }
  /** a member rises to speak */
  private newOrator() {
    const cand = this.c.seats.map((_, i) => i).filter((i) => this.occ[i] && !this.busy(i) && this.c.seats[i].row >= 1 && this.c.seats[i].row <= 6);
    if (!cand.length) return;
    const seat = cand[Math.floor(Math.random() * cand.length)];
    const a = this.makeActor(this.seatVar[seat], seat);
    if (!a) return;
    this.occ[seat] = false; this.lodT = 0;
    a.orator = true; a.mode = 'rise'; a.k = 0; a.dur = 24 + Math.random() * 22;
    const f = isFemale(this.variants[a.v].name), list = f ? MEMBERS_F : MEMBERS_M;
    a.hu.group.name = list[Math.floor(Math.random() * list.length)];
    this.atSeat(a); this.posture(a, 0, 0);
    this.actors.push(a);
  }
  get orator(): string { return this.actors.find((a) => a.orator && (a.mode === 'speak' || a.mode === 'rise'))?.hu.group.name ?? ''; }

  private step(a: Actor, dt: number, sitting: boolean): boolean {
    a.t += dt;
    switch (a.mode) {
      case 'walk': {
        const g = a.hu.group, tgt = a.path[a.pi];
        const dx = tgt.x - g.position.x, dz = tgt.z - g.position.z, d = Math.hypot(dx, dz);
        const sp = a.speed * (a.pi === a.path.length - 1 ? Math.min(1, 0.35 + d) : 1);
        if (d < 0.08 || d < sp * dt) {
          g.position.x = tgt.x; g.position.z = tgt.z;
          if (++a.pi >= a.path.length) {
            if (a.out) return false;                       // out of the door
            a.mode = 'turn'; a.t = 0;
          }
        } else {
          g.position.x += (dx / d) * sp * dt; g.position.z += (dz / d) * sp * dt;
          const want = -Math.atan2(dz, dx); let dh = want - g.rotation.y;
          while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI;
          g.rotation.y += dh * Math.min(1, dt * 7);
        }
        g.position.y = this.floorY(Math.hypot(g.position.x - this.c.S[0], g.position.z - this.c.S[1]));
        a.hu.body.position.set(0, 0, 0);
        a.hu.animate(dt, a.mode === 'walk' ? sp : 0);
        return true;
      }
      case 'turn': {   // face the chair and settle in front of the seat
        const e = this.c.seats[a.seat].m.elements, f = Math.min(1, dt * 6);
        M4.extractRotation(this.c.seats[a.seat].m); Q.setFromRotationMatrix(M4);
        a.hu.group.quaternion.slerp(Q, f);
        a.hu.group.position.x += (e[12] - a.hu.group.position.x) * f;
        a.hu.group.position.z += (e[14] - a.hu.group.position.z) * f;
        a.hu.group.position.y = e[13];
        a.hu.body.position.set(0.12, 0, 0);
        a.hu.animate(dt, 0);
        if (a.t > 0.6) { this.atSeat(a); a.mode = 'sit'; a.k = 1; }
        return true;
      }
      case 'sit':
        a.k -= dt / 1.4;
        this.posture(a, dt, Math.max(0, a.k));
        if (a.k <= 0) { this.dropActor(a); return false; }
        return true;
      case 'rise':
        a.k += dt / 1.4;
        this.posture(a, dt, Math.min(1, a.k));
        if (a.k >= 1) {
          a.t = 0;
          if (a.out) {   // step back out from the seat onto the walkway and go
            const g = a.hu.group; V.set(0.12, 0, 0).applyQuaternion(g.quaternion);
            g.position.add(V); a.hu.body.position.set(0, 0, 0);
            a.mode = 'walk';
          } else a.mode = 'speak';
        }
        return true;
      case 'speak':
        this.posture(a, dt, 1);
        this.gesture(a);
        if (a.t > a.dur || !sitting) { a.mode = 'sit'; a.k = 1; a.orator = false; }
        return true;
    }
  }

  /** every frame while the House is near the camera */
  update(dt: number, t: number, cam: THREE.Vector3, dir: THREE.Vector3, hidden: boolean) {
    const ph = this.phase(t), inside = pointInPoly(cam.x, cam.z, this.c.room);
    this.shown = true; this.group.visible = true;
    this.fillT -= dt;
    if (this.fillT <= 0) { this.fillT = inside ? 1.0 : 0.4; this.fill(ph.occ, hidden && !inside, cam, dir); }
    // people you can see walk in and out
    this.spawnT -= dt;
    if (this.spawnT <= 0 && this.actors.length < 10) {
      this.spawnT = 1.2 + Math.random() * 1.6;
      if (ph.arriving) this.walkIn(cam, dir);
      else if (ph.leaving) this.walkOut();
    }
    // a new speaker every so often while the House sits
    if (ph.sitting && !this.actors.some((a) => a.orator)) {
      this.nextOrator -= dt;
      if (this.nextOrator <= 0) { this.nextOrator = 3 + Math.random() * 4; this.newOrator(); }
    }
    this.actors = this.actors.filter((a) => { const keep = this.step(a, dt, ph.sitting); if (!keep && a.out) { this.group.remove(a.hu.group); } return keep; });
    for (const m of this.marshals) m.animate(dt, 0);
    this.lodT -= dt;
    if (this.lodT <= 0) { this.lodT = 0.35; this.updateLod(cam); }
    this.screenT -= dt;
    if (this.screenT <= 0) { this.screenT = 1; this.drawScreen(t); }
  }

  private lastScreen = '';
  drawScreen(t: number) {
    if (!this.screen) return;
    const lok = this.c.kind === 'lok', ph = this.phase(t), who = this.orator;
    const d = new Date(), clock = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const key = [ph.label, who, this.present, clock].join('|');
    if (key === this.lastScreen) return;
    this.lastScreen = key;
    const c = this.screen.cv.getContext('2d')!;
    c.fillStyle = lok ? '#0f3a33' : '#3d0f16'; c.fillRect(0, 0, 512, 288);
    c.fillStyle = lok ? '#1f6b5e' : '#7a1f2c'; c.fillRect(0, 0, 512, 54);
    c.fillStyle = '#f3e3b0'; c.font = 'bold 30px sans-serif'; c.textAlign = 'center';
    c.fillText(lok ? 'लोक सभा  ·  LOK SABHA' : 'राज्य सभा  ·  RAJYA SABHA', 256, 38);
    c.fillStyle = '#ffffff'; c.font = '24px sans-serif';
    c.fillText(ph.sitting ? this.item : ph.label, 256, 100);
    if (ph.sitting) { c.fillStyle = '#ffd27a'; c.font = 'bold 26px sans-serif'; c.fillText(who ? 'Now speaking: ' + who : `The ${this.speaker} has the floor`, 256, 150); }
    c.fillStyle = '#cfd8d6'; c.font = '20px sans-serif';
    c.fillText(`Members present: ${this.present} / ${this.c.seats.length}`, 256, 205);
    c.fillText(`${clock}  ·  सत्यमेव जयते`, 256, 250);
    this.screen.tex.needsUpdate = true;
  }
}
