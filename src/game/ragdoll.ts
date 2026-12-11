import * as THREE from 'three';
import type { World } from './world';
import { rigBones } from './models';

/*
  Ragdoll for a person's real (skinned) model: knocked over by a car or thrown by a blast, the body is a set of
  14 joints (pelvis, hips, shoulders, head, elbows, hands, knees, feet) moved by position-based dynamics:
   - torso + head are one rigid piece (every pair of its joints keeps its distance),
   - every limb bone keeps its exact length (the mesh only ever rotates bones, so nothing can stretch),
   - joint limits: elbows and knees can't fold flat or bend the wrong way,
   - every joint has a radius and sits on the ground under it (road, kerbed footpath, lawn, flyover deck) with
     friction, and is pushed out of walls and out of vehicles.
  When it has come to rest it sleeps (no more work) until something pushes it again.
  The pose is written onto the model's own bones: pelvis placed and turned with the torso, then each limb bone
  turned to point at its next joint.
*/

const J = { hips: 0, lUp: 1, rUp: 2, lSh: 3, rSh: 4, head: 5, lEl: 6, lHa: 7, rEl: 8, rHa: 9, lKn: 10, lFt: 11, rKn: 12, rFt: 13 } as const;
const BONE = ['hips', 'leftupleg', 'rightupleg', 'leftarm', 'rightarm', 'head', 'leftforearm', 'lefthand', 'rightforearm', 'righthand', 'leftleg', 'leftfoot', 'rightleg', 'rightfoot'];
const RAD = [0.13, 0.09, 0.09, 0.08, 0.08, 0.11, 0.05, 0.045, 0.05, 0.045, 0.06, 0.05, 0.06, 0.05];
/** inverse mass (torso heavy, hands and feet light) */
const INV = [0.35, 0.5, 0.5, 0.5, 0.5, 0.7, 1, 1.4, 1, 1.4, 0.8, 1.1, 0.8, 1.1];
const MU = 0.55;
const TORSO = [J.hips, J.lUp, J.rUp, J.lSh, J.rSh, J.head];
/** limb bones: [from joint, to joint, bone that turns, its child bone] */
const LIMBS: [number, number, string, string][] = [
  [J.lSh, J.lEl, 'leftarm', 'leftforearm'], [J.lEl, J.lHa, 'leftforearm', 'lefthand'],
  [J.rSh, J.rEl, 'rightarm', 'rightforearm'], [J.rEl, J.rHa, 'rightforearm', 'righthand'],
  [J.lUp, J.lKn, 'leftupleg', 'leftleg'], [J.lKn, J.lFt, 'leftleg', 'leftfoot'],
  [J.rUp, J.rKn, 'rightupleg', 'rightleg'], [J.rKn, J.rFt, 'rightleg', 'rightfoot'],
];

interface Link { a: number; b: number; d: number; min?: boolean }
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m = new THREE.Matrix4();

export interface Pusher { x: number; z: number; h: number; halfL: number; halfW: number; y: number; top: number; vx: number; vz: number }

export class Ragdoll {
  p: THREE.Vector3[] = []; v: THREE.Vector3[] = []; private prev: THREE.Vector3[] = [];
  private links: Link[] = [];
  private bones: Map<string, THREE.Object3D>;
  private hipOff = new THREE.Quaternion();
  private gy: number[] = [];
  /** how far the ground pushed each joint up this step (its normal force, for friction) */
  private push0: number[] = new Array(14).fill(0);
  /** seconds it has been still (asleep after 0.6 s) */
  still = 0;
  get asleep() { return this.still > 0.6; }
  /** fastest any joint moved last step (m/s) */
  maxSpeed = 0;
  /** each joint's radius (its surface is that far below / beside the joint) */
  static RAD = RAD;

  private constructor(private root: THREE.Object3D, bones: Map<string, THREE.Object3D>) { this.bones = bones; }

  /** Build from the model as it stands now (its current animated pose), or null if the rig lacks a needed bone. */
  static from(root: THREE.Object3D): Ragdoll | null {
    const bones = rigBones(root);
    if (!BONE.every((n) => bones.has(n))) return null;
    const r = new Ragdoll(root, bones);
    root.updateMatrixWorld(true);
    for (const n of BONE) { const w = bones.get(n)!.getWorldPosition(new THREE.Vector3()); r.p.push(w); r.prev.push(w.clone()); r.v.push(new THREE.Vector3()); r.gy.push(-Infinity); }
    const dist = (a: number, b: number) => r.p[a].distanceTo(r.p[b]);
    for (let i = 0; i < TORSO.length; i++) for (let k = i + 1; k < TORSO.length; k++) r.links.push({ a: TORSO[i], b: TORSO[k], d: dist(TORSO[i], TORSO[k]) });
    for (const [a, b] of LIMBS) r.links.push({ a, b, d: dist(a, b) });
    // joint limits: the far end of a two-bone limb can't come closer than a fold of ~25 deg (elbow) / ~35 deg (knee)
    const fold = (a: number, m: number, b: number, deg: number) => { const l1 = dist(a, m), l2 = dist(m, b), c = Math.cos((deg * Math.PI) / 180); r.links.push({ a, b, d: Math.sqrt(l1 * l1 + l2 * l2 - 2 * l1 * l2 * c), min: true }); };
    fold(J.lSh, J.lEl, J.lHa, 25); fold(J.rSh, J.rEl, J.rHa, 25); fold(J.lUp, J.lKn, J.lFt, 35); fold(J.rUp, J.rKn, J.rFt, 35);
    // the pelvis turn that goes with the torso's frame now: kept, so the pelvis follows the frame from here on
    const hips = bones.get('hips')!;
    hips.getWorldQuaternion(_q);
    r.frame(_q2);
    r.hipOff.copy(_q2.invert().multiply(_q));
    return r;
  }

  /** Give every joint a starting velocity: the pelvis gets v, legs a bit more (swept), head a bit less, plus a spin. */
  throwBy(vx: number, vy: number, vz: number, legs = 1.15, head = 0.75) {
    for (let i = 0; i < this.p.length; i++) {
      const k = i === J.lKn || i === J.rKn || i === J.lFt || i === J.rFt ? legs : i === J.head || i === J.lSh || i === J.rSh || i === J.lEl || i === J.rEl || i === J.lHa || i === J.rHa ? head : 1;
      const up = i === J.head || i === J.lSh || i === J.rSh ? 1.15 : i === J.lFt || i === J.rFt ? 0.75 : 1;
      this.v[i].set(vx * k + (Math.random() - 0.5) * 0.4, vy * up, vz * k + (Math.random() - 0.5) * 0.4);
    }
    this.still = 0;
  }

  /** Torso frame (sideways = left to right, up = hips to shoulders) as a rotation. */
  private frame(out: THREE.Quaternion) {
    const P = this.p;
    const side = _a.copy(P[J.rSh]).sub(P[J.lSh]).add(P[J.rUp]).sub(P[J.lUp]).normalize();
    const up = _b.copy(P[J.lSh]).add(P[J.rSh]).sub(P[J.lUp]).sub(P[J.rUp]).normalize();
    const fwd = _c.crossVectors(side, up).normalize();
    up.crossVectors(fwd, side).normalize();
    _m.makeBasis(side, up, fwd);
    return out.setFromRotationMatrix(_m);
  }
  /** Which way the chest faces (unit vector) and the pelvis-to-shoulders direction. */
  facing() {
    const P = this.p;
    const side = new THREE.Vector3().copy(P[J.rSh]).sub(P[J.lSh]).add(P[J.rUp]).sub(P[J.lUp]).normalize();
    const up = new THREE.Vector3().copy(P[J.lSh]).add(P[J.rSh]).sub(P[J.lUp]).sub(P[J.rUp]).normalize();
    return { fwd: new THREE.Vector3().crossVectors(side, up).normalize(), up };
  }

  /** Advance the body by dt in the world (ground, walls). */
  step(dt: number, world: World) {
    if (this.asleep) return;
    const n = Math.max(1, Math.ceil(dt / (1 / 120))), h = dt / n, P = this.p, V = this.v;
    let fastest = 0;
    for (let s = 0; s < n; s++) {
      for (let i = 0; i < P.length; i++) {
        this.prev[i].copy(P[i]);
        V[i].y -= 9.8 * h;
        V[i].multiplyScalar(1 - 0.02 * h);   // air
        P[i].addScaledVector(V[i], h);
        this.gy[i] = world.heightAt(P[i].x, P[i].z, P[i].y) + RAD[i];
      }
      this.push0.fill(0);
      for (let it = 0; it < 8; it++) {
        for (const L of this.links) this.solve(L);
        this.limits();
        for (let i = 0; i < P.length; i++) if (P[i].y < this.gy[i]) { this.push0[i] += this.gy[i] - P[i].y; P[i].y = this.gy[i]; }
      }
      // walls and buildings: the bigger joints are pushed out (the rest follow through the links)
      for (const i of [J.hips, J.head, J.lSh, J.rSh, J.lKn, J.rKn, J.lFt, J.rFt]) {
        const q = { x: P[i].x, z: P[i].z };
        if (world.resolveCircle(q, RAD[i] + 0.04, P[i].y).hit) { P[i].x = q.x; P[i].z = q.z; }
        // up on a flyover: the crash barrier (0.95 m) holds a body sliding along the deck; one thrown higher goes over
        if (P[i].y > 0.6 && P[i].y - (this.gy[i] - RAD[i]) < 0.9) {
          const bw = world.bridgeWall(P[i].x, P[i].z, P[i].y, RAD[i]);
          if (bw) { P[i].x += bw.nx * bw.pen; P[i].z += bw.nz * bw.pen; }
        }
      }
      for (let i = 0; i < P.length; i++) {
        V[i].copy(P[i]).sub(this.prev[i]).divideScalar(h);
        if (P[i].y <= this.gy[i] + 0.005) {
          // on the ground: Coulomb friction (the harder the ground pushed back this step, the more grip; cloth on
          // asphalt ~0.55), a little rolling drag, no bounce to speak of
          const vt = Math.hypot(V[i].x, V[i].z), dv = MU * (this.push0[i] / h) + 0.4 * h;
          const f = vt > 1e-6 ? Math.max(0, 1 - dv / vt) : 0;
          V[i].x *= f; V[i].z *= f;
          if (V[i].y < 0) V[i].y *= -0.1;
        }
        fastest = Math.max(fastest, V[i].length());
      }
    }
    this.maxSpeed = fastest;
    this.still = fastest < 0.06 ? this.still + dt : 0;
    if (this.asleep) for (const v of V) v.set(0, 0, 0);
  }

  private solve(L: Link) {
    const A = this.p[L.a], B = this.p[L.b];
    _a.copy(B).sub(A);
    const d = _a.length();
    if (d < 1e-6) return;
    if (L.min && d >= L.d) return;
    const wa = INV[L.a], wb = INV[L.b], k = (d - L.d) / (d * (wa + wb));
    A.addScaledVector(_a, wa * k); B.addScaledVector(_a, -wb * k);
  }
  /** Knees bend backwards only, elbows forwards only (seen from the torso). */
  private limits() {
    const P = this.p, side = _b.copy(P[J.rSh]).sub(P[J.lSh]).add(P[J.rUp]).sub(P[J.lUp]);
    const up = _c.copy(P[J.lSh]).add(P[J.rSh]).sub(P[J.lUp]).sub(P[J.rUp]);
    const fwd = new THREE.Vector3().crossVectors(side, up).normalize();
    const bend = (a: number, m: number, b: number, sign: number) => {
      const mid = _a.copy(P[a]).add(P[b]).multiplyScalar(0.5);
      const off = P[m].x * fwd.x + P[m].y * fwd.y + P[m].z * fwd.z - (mid.x * fwd.x + mid.y * fwd.y + mid.z * fwd.z);
      if (off * sign < 0) P[m].addScaledVector(fwd, -off);   // straightened at most, never bent the wrong way
    };
    bend(J.lUp, J.lKn, J.lFt, 1); bend(J.rUp, J.rKn, J.rFt, 1);
    bend(J.lSh, J.lEl, J.lHa, -1); bend(J.rSh, J.rEl, J.rHa, -1);
  }

  /** A vehicle's body (a box on the ground) pushes the joints out through its nearest side and carries them along. */
  push(o: Pusher): boolean {
    const c = Math.cos(o.h), s = Math.sin(o.h);
    let any = false;
    for (let i = 0; i < this.p.length; i++) {
      const P = this.p[i];
      if (P.y > o.top || P.y < o.y - 0.3) continue;
      const dx = P.x - o.x, dz = P.z - o.z, lx = dx * c + dz * s, lz = -dx * s + dz * c;
      const ex = o.halfL + RAD[i], ez = o.halfW + RAD[i];
      if (Math.abs(lx) >= ex || Math.abs(lz) >= ez) continue;
      const px = ex - Math.abs(lx), pz = ez - Math.abs(lz);
      // low joints under a car's flank: pushed out sideways or up onto nothing, never left inside the body
      const nx = px < pz ? Math.sign(lx) || 1 : 0, nz = px < pz ? 0 : Math.sign(lz) || 1;
      const wx = nx * c - nz * s, wz = nx * s + nz * c, pen = Math.min(px, pz);
      P.x += wx * pen; P.z += wz * pen;
      const vn = this.v[i].x * wx + this.v[i].z * wz, cn = o.vx * wx + o.vz * wz;
      if (vn < cn) { this.v[i].x += wx * (cn - vn); this.v[i].z += wz * (cn - vn); }
      any = true;
    }
    if (any) this.still = 0;
    return any;
  }

  /** Pelvis position (world). */
  get hips() { return this.p[J.hips]; }

  /** Write the pose onto the model's bones. */
  apply() {
    const B = this.bones, hips = B.get('hips')!, par = hips.parent!;
    this.root.updateMatrixWorld(true);
    // pelvis: placed at its joint, turned with the torso
    this.frame(_q).multiply(this.hipOff);
    par.getWorldQuaternion(_q2);
    hips.quaternion.copy(_q2.invert().multiply(_q));
    hips.position.copy(par.worldToLocal(_a.copy(this.p[J.hips])));
    hips.updateMatrixWorld(true);
    // limbs: each bone turned to point at its next joint
    for (const [, b, bn, cn] of LIMBS) aim(B.get(bn)!, B.get(cn)!, this.p[b]);
  }
}

/** Turn `bone` (world space, least rotation) so its child joint lies towards `target`. */
function aim(bone: THREE.Object3D, child: THREE.Object3D, target: THREE.Vector3) {
  bone.getWorldPosition(_a); child.getWorldPosition(_b);
  const cur = _b.sub(_a).normalize(), want = _c.copy(target).sub(_a);
  if (want.lengthSq() < 1e-8) return;
  want.normalize();
  _q.setFromUnitVectors(cur, want);
  bone.getWorldQuaternion(_q2).premultiply(_q);
  bone.parent!.getWorldQuaternion(_q);
  bone.quaternion.copy(_q.invert().multiply(_q2));
  bone.updateMatrixWorld(true);
}
