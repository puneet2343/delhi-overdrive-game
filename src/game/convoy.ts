/**
 * A VIP convoy to the Parliament, now and then while you are nearby:
 * a pilot car with a flashing light bar, the VIP's car with the tricolour on its wing and an escort car come in by
 * road through a vehicle gate and draw up at one of the ceremonial porches. Police officers step out and stand
 * watch, the personal security officers get out and open the VIP's door, the VIP gets out and walks up the steps
 * between them, the great bronze doors swing open and close behind. The cars then pull forward and park. Later the
 * VIP comes out, walks to the car, everyone gets back in and the convoy leaves by the gate and drives off.
 * If the player breaks it up (steals or wrecks a car, a shoot-out), the convoy is abandoned: cars become ordinary
 * parked cars and the officers carry on as ordinary police.
 */
import * as THREE from 'three';
import { Ped, Human } from './people';
import { Vehicle } from './vehicles';
import { forceModel, humanModel } from './models';
import { wearOutfit, sizeTo, mpLook } from './attire';
import type { Estate } from './parliament';
import type { World } from './world';
import { edgePose, type Traffic, type Police } from './traffic';
import type { Duties } from './duty';
import { angleDiff, clamp } from './util';

interface Host {
  scene: THREE.Scene; world: World; peds: Ped[]; t: number; camera: THREE.PerspectiveCamera;
  traffic: Traffic; police: Police; duties: Duties; player: { x: number; z: number };
  hiddenAt(x: number, z: number, far?: number): boolean;
}
type Porch = Estate['porches'][number];
type Stage = 'idle' | 'inbound' | 'unload' | 'walkIn' | 'park' | 'inside' | 'walkOut' | 'load' | 'outbound';
interface Car { v: Vehicle; s: number; sp: number }

const P2 = (x: number, z: number) => ({ x, z });
export class Convoy {
  stage: Stage = 'idle';
  private next = 25;               // first convoy soon after you get near
  private cars: Car[] = [];
  private route: { x: number; z: number }[] = [];
  private exitRoute: { x: number; z: number }[] = [];
  private porch: Porch | null = null;
  private stopAt = P2(0, 0); private parkAt = P2(0, 0);
  private crew: Ped[] = [];        // police officers from the escort cars
  private pso: Ped[] = [];         // personal security officers
  private vip: Human | null = null;
  private vipPath: THREE.Vector3[] = []; private vipI = 0; private vipDoor = '';
  private t = 0; private doorOpen = 0; private doorWant = 0;
  private flag: THREE.Group | null = null; private bar: THREE.Mesh[] = [];
  name = '';
  /** why the last plan failed (for tests) */
  why = ''; dbg = '';

  constructor(private g: Host, private estate: Estate) {}

  /* ---------------- planning ---------------- */
  private clear(ax: number, az: number, bx: number, bz: number, r = 2.2) {
    const d = Math.hypot(bx - ax, bz - az), n = Math.ceil(d / 1.5);
    for (let i = 1; i < n; i++) if (this.g.world.solidAt(ax + ((bx - ax) * i) / n, az + ((bz - az) * i) / n, r)) return false;
    return true;
  }
  /** A drivable way across the grounds from a to b (2 m grid, cars kept 1.7 m off anything solid), smoothed into
      a few straight runs. Null if there is none. */
  gridPath(a: { x: number; z: number }, b: { x: number; z: number }, r = 2.2): { x: number; z: number }[] | null {
    const it = this.gridPathSteps(a, b, r); let s = it.next();
    while (!s.done) s = it.next();
    return s.value;
  }
  /** the grounds don't change: drives found (or not found) once are kept */
  private static paths = new Map<string, { x: number; z: number }[] | null>();
  /** gridPath, a piece at a time: yields every few thousand cells searched, so the search can be spread over
      frames (a search with no way through looks at the whole box: ~100 ms at once) */
  *gridPathSteps(a: { x: number; z: number }, b: { x: number; z: number }, r = 2.2): Generator<void, { x: number; z: number }[] | null> {
    const key = `${a.x.toFixed(1)},${a.z.toFixed(1)}>${b.x.toFixed(1)},${b.z.toFixed(1)}|${r}`;
    const known = Convoy.paths.get(key);
    if (known !== undefined) return known && known.map((p) => ({ ...p }));
    const found = yield* this.searchGrid(a, b, r);
    Convoy.paths.set(key, found && found.map((p) => ({ ...p })));
    return found;
  }
  private *searchGrid(a: { x: number; z: number }, b: { x: number; z: number }, r: number): Generator<void, { x: number; z: number }[] | null> {
    const cs = 2, m = 50;
    const minx = Math.min(a.x, b.x) - m, minz = Math.min(a.z, b.z) - m;
    const W = Math.ceil((Math.max(a.x, b.x) + m - minx) / cs), H = Math.ceil((Math.max(a.z, b.z) + m - minz) / cs);
    if (W * H > 300000) return null;
    const blk = new Int8Array(W * H).fill(-1);
    const cell = (x: number, z: number) => Math.floor((z - minz) / cs) * W + Math.floor((x - minx) / cs);
    const s0 = cell(a.x, a.z), g0 = cell(b.x, b.z);
    // 0 open, 1 blocked, 2 close to something (allowed, but avoided)
    const porch = (x: number, z: number) => this.estate.porches.some((po) => {
      const u = (x - po.x) * po.ux + (z - po.z) * po.uz, o = (x - po.x) * po.dx + (z - po.z) * po.dz;
      return o > -1 && o < po.D + 4.5 && Math.abs(u) < po.W / 2 + po.steps * 0.6 + 4.5;
    });
    const free = (i: number) => {
      if (i === s0 || i === g0) return true;
      if (blk[i] < 0) {
        const x = minx + ((i % W) + 0.5) * cs, z = minz + (Math.floor(i / W) + 0.5) * cs;
        blk[i] = porch(x, z) || this.g.world.solidAt(x, z, r) ? 1 : this.g.world.solidAt(x, z, r + 3) ? 2 : 0;
      }
      return blk[i] !== 1;
    };
    const gx = g0 % W, gz = Math.floor(g0 / W);
    const cost = new Float32Array(W * H).fill(Infinity), from = new Int32Array(W * H).fill(-1);
    const heap: [number, number][] = [];
    const push = (f: number, i: number) => { heap.push([f, i]); let k = heap.length - 1; while (k > 0) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; } };
    const pop = () => { const top = heap[0], end = heap.pop()!; if (heap.length) { heap[0] = end; let k = 0; for (;;) { const l = 2 * k + 1, rr = l + 1; let mm = k; if (l < heap.length && heap[l][0] < heap[mm][0]) mm = l; if (rr < heap.length && heap[rr][0] < heap[mm][0]) mm = rr; if (mm === k) break; [heap[mm], heap[k]] = [heap[k], heap[mm]]; k = mm; } } return top; };
    cost[s0] = 0; push(0, s0);
    let n = 0;
    while (heap.length && n++ < 120000) {
      const [, i] = pop();
      if (i === g0) break;
      if ((n & 2047) === 0) yield;
      const x = i % W, z = Math.floor(i / W);
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dz) continue;
        const nx = x + dx, nz = z + dz;
        if (nx < 0 || nz < 0 || nx >= W || nz >= H) continue;
        const j = nz * W + nx;
        if (!free(j)) continue;
        const c = cost[i] + (dx && dz ? 1.414 : 1) * (blk[j] === 2 ? 3 : 1);
        if (c < cost[j]) { cost[j] = c; from[j] = i; push(c + Math.hypot(nx - gx, nz - gz), j); }
      }
    }
    if (from[g0] < 0) return null;
    const raw: { x: number; z: number }[] = [];
    for (let i = g0; i >= 0 && i !== s0; i = from[i]) raw.unshift({ x: minx + ((i % W) + 0.5) * cs, z: minz + (Math.floor(i / W) + 0.5) * cs });
    raw.unshift({ x: a.x, z: a.z }); raw[raw.length - 1] = { x: b.x, z: b.z };
    // string-pull: keep only the corners
    const out = [raw[0]];
    let k = 0;
    while (k < raw.length - 1) {
      let j = raw.length - 1;
      while (j > k + 1 && !this.clear(raw[k].x, raw[k].z, raw[j].x, raw[j].z, r * 0.8)) j--;
      out.push(raw[j]); k = j;
    }
    return out;
  }
  /** a porch and a gate with a drive between them: road -> gate -> across the grounds -> run-up -> stop -> park */
  private plan(): boolean {
    const it = this.planSteps(); let s = it.next();
    while (!s.done) s = it.next();
    return s.value;
  }
  /** plan(), a piece at a time (see gridPathSteps) */
  private planning: Generator<void, boolean> | null = null;
  private *planSteps(): Generator<void, boolean> {
    const E = this.estate;
    const ex = E.porches.reduce((a, p) => a + p.x, 0) / Math.max(1, E.porches.length), ez = E.porches.reduce((a, p) => a + p.z, 0) / Math.max(1, E.porches.length);
    const porches = E.porches.filter((p) => p.big).sort(() => Math.random() - 0.5);
    for (const po of porches) for (const dir of Math.random() < 0.5 ? [1, -1] : [-1, 1]) {
      const o = po.D + 2 + po.steps * 0.2 + 4.2;     // kerb in front of the lowest step
      // the VIP's car (second) stops square in front of the steps: the pilot 11 m on, past the porch's end
      const stop = P2(po.x + po.dx * o + po.ux * dir * 11, po.z + po.dz * o + po.uz * dir * 11);
      const run = P2(stop.x - po.ux * dir * 40, stop.z - po.uz * dir * 40);
      const park = P2(stop.x + po.ux * dir * 34, stop.z + po.uz * dir * 34);
      if (!this.clear(run.x, run.z, stop.x, stop.z, 1.6) || !this.clear(stop.x, stop.z, park.x, park.z, 1.6)) continue;
      const gates = [...E.vehicleGates].filter((g) => g.w >= 5.5 && (g.nx || g.nz)).sort((p, q) => Math.hypot(p.x - run.x, p.z - run.z) - Math.hypot(q.x - run.x, q.z - run.z)).slice(0, 3);
      for (const gt of gates) {
        // n points out of the grounds; line up 16 m out, straight through the middle of the gate (barricades and
        // the guard stand at its edges), then across the grounds
        const sg = (gt.x - ex) * gt.nx + (gt.z - ez) * gt.nz >= 0 ? 1 : -1;   // the gate's normal, turned to point out
        const gp = (o: number) => P2(gt.x + gt.nx * sg * o, gt.z + gt.nz * sg * o);
        const gOut = gp(16), gIn = gp(-8);
        const inPath = yield* this.gridPathSteps(gIn, run);
        if (!inPath) continue;
        const outPath = yield* this.gridPathSteps(park, gIn);
        if (!outPath) continue;
        this.porch = po; this.stopAt = stop; this.parkAt = park;
        let road: { x: number; z: number }[] = [];
        for (let k = 0; k < 10 && road.length < 8; k++) {
          const spot = this.roadSpot(gOut.x, gOut.z, 150, 320, true);
          if (!spot) continue;
          road = this.roadPath(spot.x, spot.z, gOut.x, gOut.z);
          const hid = this.g.traffic.hiddenAt;
          if (hid && road.length >= 8 && [road[0], road[2], road[4]].some((p) => !hid(p.x, p.z))) { road = []; this.why = 'start in view'; }
        }
        if (road.length < 8) continue;
        // the three cars on the road itself, 11 m apart, the pilot in front
        const at = [road[4], road[2], road[0]];
        this.route = [...road, gOut, gp(7), gp(0), ...inPath, stop];
        this.inside = road.length;
        this.exitRoute = [...outPath, gp(0), gp(7), gOut]; this.outN = this.exitRoute.length - 1;
        return this.spawn(at, road[5]);
      }
    }
    this.why = 'no drive from a gate to a porch';
    return false;
  }
  private inside = 0; private outN = 0;
  /** the road route from a to b as points every 5.5 m along each road's own curve, in the left-hand lane */
  private roadPath(ax: number, az: number, bx: number, bz: number) {
    const nodes = this.g.world.nodes, pts = this.g.police.route(ax, az, bx, bz);
    const byPos = new Map<string, number>();
    for (const n of nodes) byPos.set(n.x + ',' + n.z, n.id);
    const ids = pts.map((p) => byPos.get(p.x + ',' + p.z) ?? -1);
    const out: { x: number; z: number }[] = [];
    for (let k = 0; k + 1 < ids.length; k++) {
      const a = ids[k], b2 = ids[k + 1];
      const ref = a >= 0 ? nodes[a].out.find((r) => (r.forward ? r.edge.b : r.edge.a) === b2) : undefined;
      if (!ref) { out.push(pts[k + 1]); continue; }
      const e = ref.edge, lane = e.oneway ? 0 : e.w * 0.25;
      for (let s = k ? 5.5 : 0; s < e.len; s += 5.5) { const q = edgePose(e, ref.forward, s, lane); out.push({ x: q.x, z: q.z }); }
    }
    if (pts.length) out.push(pts[pts.length - 1]);
    return out;
  }
  /** a point on a road minD..maxD from (x, z) (the world's picker tries only a few edges a call: ask often) */
  private roadSpot(x: number, z: number, minD: number, maxD: number, unseen: boolean) {
    for (let k = 0; k < 120; k++) {
      const r = this.g.world.randomRoadSpot(x, z, minD, maxD, Math.random, 0.6);
      if (!r) continue;
      const p = edgePose(r.edge, r.forward, r.s, r.edge.w * 0.25);
      if (unseen && this.g.traffic.hiddenAt && !this.g.traffic.hiddenAt(p.x, p.z)) continue;
      return p;
    }
    return null;
  }

  private spawn(at: { x: number; z: number }[], ahead: { x: number; z: number }) {
    if (this.g.traffic.hiddenAt && at.some((p) => !this.g.traffic.hiddenAt!(p.x, p.z))) { this.why = 'spawn in view'; return false; }
    const models = ['fortuner', Math.random() < 0.5 ? 'rangerover' : 'sclass', 'fortuner'];
    this.cars = models.map((file, i) => {
      forceModel(file);
      const v = new Vehicle('car');
      const p = at[i], q = i ? at[i - 1] : ahead;
      v.x = p.x; v.z = p.z; v.h = Math.atan2(q.z - p.z, q.x - p.x); v.speed = 0;
      v.keep = true; v.setDriver('ai'); v.ai = null; v.crewDress = 'security';
      this.g.traffic.vehicles.push(v); this.g.scene.add(v.group);
      return { v, s: 0, sp: 0 };
    });
    this.setPath(this.route);
    this.insideS = this.cum[Math.min(this.cum.length - 1, this.project(this.route[this.inside].x, this.route[this.inside].z, true))] ?? 0;
    for (const c of this.cars) { c.s = this.cum[this.project(c.v.x, c.v.z, true)]; }
    // the VIP's car: the national flag on the front wing; the pilot: a red-blue light bar on the roof
    const vip = this.cars[1].v, pilot = this.cars[0].v;
    this.flag = this.makeFlag(vip);
    const roof = ((pilot.group.children[0]?.userData.height as number | undefined) ?? 1.75) + 0.05;
    this.bar = [0xff2020, 0x2050ff].map((c, i) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.09, 0.55), new THREE.MeshStandardMaterial({ color: c, emissive: c, emissiveIntensity: 0.2 }));
      m.position.set(-0.2, roof, (i ? 1 : -1) * 0.3); pilot.group.add(m); return m;
    });
    this.name = pickVip();
    this.stage = 'inbound'; this.t = 0;
    return true;
  }
  private makeFlag(v: Vehicle) {
    const g = new THREE.Group();
    const cv = document.createElement('canvas'); cv.width = 96; cv.height = 64;
    const c = cv.getContext('2d')!;
    c.fillStyle = '#ff9933'; c.fillRect(0, 0, 96, 21); c.fillStyle = '#ffffff'; c.fillRect(0, 21, 96, 22); c.fillStyle = '#138808'; c.fillRect(0, 43, 96, 21);
    c.strokeStyle = '#000080'; c.lineWidth = 1.5; c.beginPath(); c.arc(48, 32, 9, 0, Math.PI * 2); c.stroke();
    for (let k = 0; k < 24; k++) { const a = (k / 24) * Math.PI * 2; c.beginPath(); c.moveTo(48, 32); c.lineTo(48 + Math.cos(a) * 9, 32 + Math.sin(a) * 9); c.stroke(); }
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.5, 5), new THREE.MeshStandardMaterial({ color: 0xd0d0d0, metalness: 0.8, roughness: 0.3 }));
    pole.position.y = 0.25;
    const cloth = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.2, 6, 1), new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.8 }));
    cloth.position.set(-0.15, 0.4, 0);
    g.add(pole, cloth);
    const L = v.halfL ?? 2.4, Wd = v.halfW ?? 0.95;
    g.position.set(L * 0.82, 0.86, Wd * 0.8);
    v.group.add(g);
    g.userData.cloth = cloth;
    return g;
  }

  /* ---------------- driving ---------------- */
  /** steer at (tx, tz) at up to `vmax`, stopping on the point if `stop` */
  private drive(v: Vehicle, tx: number, tz: number, dt: number, vmax: number, stop: boolean) {
    const d = Math.hypot(tx - v.x, tz - v.z), want = Math.atan2(tz - v.z, tx - v.x), diff = angleDiff(v.h, want);
    let target = vmax;
    if (stop) target = Math.min(target, Math.sqrt(2 * 2.6 * Math.max(0, d - 0.6)));
    target = Math.min(target, 4 + 26 * Math.max(0, 1 - Math.abs(diff) / 1.1));
    let throttle = 0, brake = 0;
    if (v.speed < target - 0.3) throttle = clamp((target - v.speed) / 4, 0.15, 1);
    else if (v.speed > target + 0.3) brake = clamp((v.speed - target) / 5, 0.1, 1);
    if (stop && d < 0.8) { throttle = 0; brake = 1; }
    let steer = clamp(diff * 2.2, -1, 1);
    // stuck against something: back off for a moment with the wheel the other way, then try again
    if (throttle > 0.1 && Math.abs(v.speed) < 0.5) v.stuckT += dt; else v.stuckT = 0;
    if (v.stuckT > 1.5) { v.reverseT = 1.2; v.stuckT = 0; }
    if (v.reverseT > 0) { v.reverseT -= dt; throttle = 0; brake = 1; steer = -steer; }
    if (v === this.cars[0]?.v) this.dbg = `d${d.toFixed(0)} diff${diff.toFixed(2)} t${throttle.toFixed(2)} b${brake.toFixed(2)} tg${target.toFixed(1)}`;
    v.drive(dt, throttle, brake, steer, false, this.g.world);
    return d;
  }
  /* The convoy moves as one along a smoothed path: each car keeps 11 m behind the one ahead, eases into curves,
     comes to a gentle stop at the end. (Driven along the path rather than by tyre physics: a convoy through a
     narrow gate never gets caught on a pier.) */
  private path: { x: number; z: number }[] = []; private cum: number[] = []; private insideS = 0;
  private setPath(pts: { x: number; z: number }[]) {
    let p = pts.filter((q, i) => i === 0 || Math.hypot(q.x - pts[i - 1].x, q.z - pts[i - 1].z) > 0.5);
    for (let k = 0; k < 2; k++) {   // round the corners (Chaikin)
      const q = [p[0]];
      for (let i = 0; i + 1 < p.length; i++) { const a = p[i], b = p[i + 1]; q.push(P2(a.x * 0.75 + b.x * 0.25, a.z * 0.75 + b.z * 0.25), P2(a.x * 0.25 + b.x * 0.75, a.z * 0.25 + b.z * 0.75)); }
      q.push(p[p.length - 1]); p = q;
    }
    this.path = p; this.cum = [0];
    for (let i = 1; i < p.length; i++) this.cum.push(this.cum[i - 1] + Math.hypot(p[i].x - p[i - 1].x, p[i].z - p[i - 1].z));
  }
  /** index of the path point nearest (x, z) (first = search from the start) */
  private project(x: number, z: number, _first = true) {
    let bi = 0, bd = Infinity;
    for (let i = 0; i < this.path.length; i++) { const d = Math.hypot(this.path[i].x - x, this.path[i].z - z); if (d < bd) { bd = d; bi = i; } }
    return bi;
  }
  private sample(s: number) {
    const c = this.cum, L = c[c.length - 1];
    s = Math.max(0, Math.min(L, s));
    let lo = 0, hi = c.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m] <= s) lo = m; else hi = m; }
    const f = (s - c[lo]) / Math.max(1e-6, c[hi] - c[lo]), a = this.path[lo], b = this.path[hi];
    return P2(a.x + (b.x - a.x) * f, a.z + (b.z - a.z) * f);
  }
  private glide(dt: number, vmax: (s: number) => number) {
    const L = this.cum[this.cum.length - 1];
    let arrived = true;
    this.cars.forEach((c, i) => {
      const v = c.v;
      if (v.dead || v.driver !== 'ai') return;
      const goal = i === 0 ? L : Math.min(L - i * 11, this.cars[i - 1].s - 11);
      const a = this.sample(c.s), b = this.sample(c.s + 4), d2 = this.sample(c.s + 14);
      const turn = Math.abs(angleDiff(Math.atan2(b.z - a.z, b.x - a.x), Math.atan2(d2.z - b.z, d2.x - b.x)));
      const lim = vmax(c.s), cap = 3.5 + (lim - 3.5) * Math.max(0, 1 - turn / 0.8);
      const want = Math.max(0, Math.min(lim, cap, Math.sqrt(2 * 2.2 * Math.max(0, goal - c.s))));
      c.sp += clamp(want - c.sp, -4.5 * dt, 2.4 * dt);
      c.s = Math.min(Math.max(c.s, goal), c.s + Math.max(0, c.sp) * dt);
      if (goal < c.s) c.s = Math.max(goal, c.s - 0);   // never runs into the car ahead
      const p = this.sample(c.s), q0 = this.sample(c.s - 1.5), q1 = this.sample(c.s + 1.5);
      const hd = Math.atan2(q1.z - q0.z, q1.x - q0.x), dh = angleDiff(v.h, hd);
      v.h += dh * Math.min(1, dt * 8);
      v.x = p.x; v.z = p.z; v.y = this.g.world.heightAt(p.x, p.z, v.y);
      v.speed = c.sp; v.vx = Math.cos(v.h) * c.sp; v.vz = Math.sin(v.h) * c.sp;
      v.steerVis += (clamp(dh * 4, -0.6, 0.6) - v.steerVis) * Math.min(1, dt * 5);
      if (goal - c.s > 0.6 || c.sp > 0.15) arrived = false;
    });
    return arrived;
  }
  /** leaving: back across the grounds, out of the gate and on along the roads */
  private depart() {
    const far = this.exitRoute[this.exitRoute.length - 1];
    const spot = this.roadSpot(far.x, far.z, 220, 360, false);
    const road = spot ? this.roadPath(far.x, far.z, spot.x, spot.z) : [];
    this.regroup([...this.exitRoute.slice(1), ...road]);
    const k = this.project(far.x, far.z);
    this.insideS = this.cum[k];
  }
  private hold() { for (const c of this.cars) { c.sp = 0; c.v.speed = 0; c.v.vx = 0; c.v.vz = 0; } }
  /** a new path for the whole convoy, from where the cars are now (last car first) */
  private regroup(ahead: { x: number; z: number }[]) {
    this.setPath([...[...this.cars].reverse().map((c) => P2(c.v.x, c.v.z)), ...ahead]);
    for (const c of this.cars) c.s = this.cum[this.project(c.v.x, c.v.z)];
  }

  /* ---------------- people ---------------- */
  private officer(v: Vehicle, door: string | null, dress: 'police' | 'security', then: (p: Ped) => void) {
    const p = new Ped();
    if (!p.placeAt(this.g.world, v.x, v.z)) return null;
    p.dead = true;
    p.cop = true; p.armed = true; p.brave = true; p.hp = 150;
    if (dress === 'police') { p.human.setDress('police'); p.job = 'Delhi Police · VIP escort'; }
    else { p.human.setDress('security'); p.job = 'Personal Security Officer'; }
    this.g.duties.alight(v, door, p, false, () => then(p));
    return p;
  }
  private porchY(o: number) {   // height of the porch steps at distance o in front of the door line
    const po = this.porch!;
    let n = 0;
    for (let i = 0; i < po.steps; i++) if (o >= 0 && o <= po.D * (1 - i / po.steps) + 2) n++;
    return 0.18 * n + 0.06;
  }
  private porchO(x: number, z: number) { const po = this.porch!; return (x - po.x) * po.dx + (z - po.z) * po.dz; }

  /* ---------------- every frame ---------------- */
  update(dt: number) {
    const G = this.g;
    if (this.stage === 'idle') {
      if (!this.estate.porches.length) return;
      const near = Math.hypot(G.player.x - this.estate.porches[0].x, G.player.z - this.estate.porches[0].z) < 420;
      this.next -= dt * (near ? 1 : 0.25);
      // planning runs ~3 ms a frame until it has an answer
      if (this.planning) {
        const t0 = performance.now(); let st = this.planning.next();
        while (!st.done && performance.now() - t0 < 3) st = this.planning.next();
        if (st.done) { this.planning = null; this.next = st.value ? 240 + Math.random() * 120 : 12; }
        if (this.stage === 'idle') return;
      } else {
        if (this.next <= 0) { this.next = 25; if (near && G.police.stars === 0) this.planning = this.planSteps(); }
        return;
      }
    }
    this.t += dt;
    // abandoned: a car taken / destroyed / gunfire with stars
    if (this.cars.some((c) => c.v.dead || c.v.driver === 'player') || G.police.stars >= 2) { this.abandon(); return; }
    // the light bar flashes, the flag flutters
    this.bar.forEach((m, i) => { ((m.material as THREE.MeshStandardMaterial).emissiveIntensity = Math.sin(G.t * 9 + i * Math.PI) > 0.3 && this.stage !== 'inside' ? 3 : 0.2); });
    if (this.flag) { const cl = this.flag.userData.cloth as THREE.Mesh; cl.rotation.y = Math.sin(G.t * 7) * 0.12 * Math.min(1, Math.abs(this.cars[1].v.speed) / 4 + 0.2); }
    this.swingDoors(dt);
    const vipCar = this.cars[1].v, po = this.porch!;
    switch (this.stage) {
      case 'inbound': {
        if (this.glide(dt, (s) => (s > this.insideS - 25 ? 6 : 13))) { this.stage = 'unload'; this.t = 0; }
        if (this.t > 140) this.abandon();
        break;
      }
      case 'unload':
        this.hold();
        if (this.t > 0.6 && !this.crew.length) {
          // escort officers out first, to stand watch at their cars
          for (const c of [this.cars[0], this.cars[2]]) {
            const p = this.officer(c.v, c.v.passengerDoor ?? c.v.driverDoor, 'police', (q) => {
              const fx = Math.cos(c.v.h), fz = Math.sin(c.v.h), side = -1;
              q.task = { kind: 'stand', x: q.x, z: q.z, h: Math.atan2(fz * 0 + side * fx, fx * 0 - side * fz) };
            });
            if (p) this.crew.push(p);
          }
          // the PSO in front gets out and goes round to the VIP's door, the porch side
          const door = vipCar.nearestDoor(po.x, po.z).key;
          this.vipDoor = door;
          const pso1 = this.officer(vipCar, vipCar.passengerDoor ?? vipCar.driverDoor, 'security', (q) => {
            const ds = vipCar.doorSpotFor(door, 1.1) ?? { x: q.x, z: q.z };
            q.task = { kind: 'walk', x: ds.x, z: ds.z, speed: 1.6, then: () => { q.task = { kind: 'stand', x: q.x, z: q.z, h: Math.atan2(po.dz, po.dx) }; } };
          });
          if (pso1) this.pso.push(pso1);
          const far = (vipCar.doors ?? []).map((d) => d.key).find((k) => k !== door && k !== vipCar.driverDoor && k !== vipCar.passengerDoor) ?? null;
          G.duties.after(1.2, () => { if (this.stage !== 'unload') return; const p2 = this.officer(vipCar, far, 'security', (q) => { q.task = { kind: 'stand', x: q.x, z: q.z, h: vipCar.h }; }); if (p2) this.pso.push(p2); });
        }
        if (this.t > 4.2 && !this.vip) this.vipOut();
        if (this.vip && this.t > 5.6) { this.stage = 'walkIn'; this.t = 0; this.vipPath = this.pathToDoor(); this.vipI = 0; }
        break;
      case 'walkIn':
        this.hold();
        if (this.walkVip(dt, this.vipPath, true)) { this.stage = 'park'; this.t = 0; this.hideVip(); }
        break;
      case 'park': {
        // officers back in, the cars pull forward and park in line
        if (this.t < 0.1) for (const p of this.crew) { const c = this.cars.find((k) => Math.hypot(k.v.x - p.x, k.v.z - p.z) < 8) ?? this.cars[0]; G.duties.board(p, c.v, c.v.passengerDoor ?? c.v.driverDoor, false); }
        if (this.t > 0.2 && this.crew.some((p) => !p.dead)) { this.hold(); break; }
        if (this.crew.length) { this.crew = []; this.regroup([this.parkAt]); }
        if (this.glide(dt, () => 4) || this.t > 40) { this.stage = 'inside'; this.t = 0; this.next = 70 + Math.random() * 70; }
        break;
      }
      case 'inside':
        this.hold();
        this.next -= dt;
        if (this.next <= 0) { this.stage = 'walkOut'; this.t = 0; this.vipBack(); }
        break;
      case 'walkOut':
        this.hold();
        if (this.vip && this.walkVip(dt, this.vipPath, false)) {
          // into the car
          vipCar.setDoor(this.vipDoor, true);
          G.duties.after(0.9, () => { vipCar.setDoor(this.vipDoor, false); });
          this.hideVip();
          for (const p of this.pso) if (!p.dead) G.duties.board(p, vipCar, null, false);
          this.stage = 'load'; this.t = 0;
        }
        break;
      case 'load':
        this.hold();
        if (this.t > 1.5 && this.pso.every((p) => p.dead)) { this.pso = []; this.stage = 'outbound'; this.t = 0; this.depart(); }
        if (this.t > 15) { this.pso = []; this.stage = 'outbound'; this.t = 0; this.depart(); }
        break;
      case 'outbound': {
        this.glide(dt, (s) => (s < this.insideS ? 6 : 13));
        const pl = G.player, gone = this.cars.every((c) => Math.hypot(c.v.x - pl.x, c.v.z - pl.z) > 140 && (!G.traffic.hiddenAt || G.traffic.hiddenAt(c.v.x, c.v.z)));
        if ((this.t > 20 && gone) || this.t > 200) this.finish();
        break;
      }
    }
    // the VIP's escort: the two PSOs keep beside the VIP while walking
    if (this.vip?.group.visible && (this.stage === 'walkIn' || this.stage === 'walkOut')) {
      const vp = this.vip.group.position, h = -this.vip.group.rotation.y;
      this.pso.forEach((p, i) => {
        if (p.dead || (p.task && p.task.kind !== 'stand' && p.task.kind !== 'walk')) return;
        const s = i ? 1 : -1, fx = Math.cos(h), fz = Math.sin(h);
        let tx = vp.x - fx * 1.1 + -fz * s * 1.2, tz = vp.z - fz * 1.1 + fx * s * 1.2;
        if (this.porchO(tx, tz) < 1.6) { tx += po.dx * (1.6 - this.porchO(tx, tz)); tz += po.dz * (1.6 - this.porchO(tx, tz)); }   // they wait at the door
        p.task = { kind: 'walk', x: tx, z: tz, speed: 1.6, then: () => { p.task = { kind: 'stand', x: p.x, z: p.z, h: Math.atan2(po.dz, po.dx) }; } };
      });
    }
    // up and down the steps
    for (const p of this.pso) if (!p.dead && p.task) { const o = this.porchO(p.x, p.z); if (o > -0.5 && o < po.D + 4) { p.y = this.porchY(o); p.sync(); } }
  }

  /* ---------------- the VIP ---------------- */
  private vipOut() {
    const v = this.cars[1].v, po = this.porch!;
    const look = mpLook();
    if (look.o && look.o.g === 'kurta') look.o = { ...look.o, g: 'jacket', main: 0xf6f3ea };   // white kurta + Nehru jacket
    const nm = look.name;
    Human.nextModel = nm;   // built as this person straight away (not a random one first, then swapped)
    const h = new Human();
    if (!h.real) return;
    if (h.real.name !== nm) { const r = humanModel(false, nm); if (r) { h.body.remove(h.real.root); h.real = r; h.body.add(r.root); } }
    sizeTo(h.real!, 0.6);
    wearOutfit(h.real!.root, look.o);
    v.setDoor(this.vipDoor, true);
    const ds = v.doorSpotFor(this.vipDoor, 0.9);
    const sx = ds?.ix ?? v.x, sz = ds?.iz ?? v.z;
    h.group.position.set(sx, 0.06, sz);
    h.group.rotation.y = -Math.atan2(po.dz, po.dx) + Math.PI;
    this.g.scene.add(h.group);
    this.vip = h;
    this.vipPath = ds ? [new THREE.Vector3(ds.x, 0, ds.z)] : [];
    this.vipI = 0;
    this.g.duties.after(1.6, () => v.setDoor(this.vipDoor, false));
  }
  /** car door -> foot of the steps -> up to the bronze doors -> into the vestibule */
  private pathToDoor() {
    const po = this.porch!, p = this.vip!.group.position;
    const s = (p.x - po.x) * po.ux + (p.z - po.z) * po.uz, sc = clamp(s, -2.5, 2.5);
    const at = (u: number, o: number) => new THREE.Vector3(po.x + po.ux * u + po.dx * o, 0, po.z + po.uz * u + po.dz * o);
    return [at(sc, po.D + 3.6), at(0, po.D * 0.6), at(0, 1.4), at(0, -1.6)];
  }
  private vipBack() {
    const po = this.porch!, v = this.cars[1].v;
    if (!this.vip) return;
    const at = (u: number, o: number) => new THREE.Vector3(po.x + po.ux * u + po.dx * o, 0, po.z + po.uz * u + po.dz * o);
    const st = at(0, -1.6);
    this.vip.group.position.set(st.x, this.porchY(-1), st.z);
    this.vip.group.visible = true; this.g.scene.add(this.vip.group);
    const ds = v.doorSpotFor(this.vipDoor, 0.9) ?? { x: v.x, z: v.z };
    this.vipPath = [at(0, 1.4), at(0, po.D * 0.6), at(0, po.D + 3.4), new THREE.Vector3(ds.x, 0, ds.z)];
    this.vipI = 0;
  }
  private hideVip() { if (this.vip) { this.vip.group.visible = false; this.g.scene.remove(this.vip.group); } }
  /** walk the path; the doors open as the VIP comes up to them */
  private walkVip(dt: number, path: THREE.Vector3[], inward: boolean) {
    const h = this.vip!, g = h.group;
    if (this.vipI >= path.length) return true;
    // wait at the door until it is open
    const o = this.porchO(g.position.x, g.position.z);
    this.doorWant = (inward ? o < 7 : this.vipI < 2) ? 1 : 0;
    if (!inward && this.vipI >= 2) this.doorWant = 0;
    const tgt = path[this.vipI];
    const blocked = (inward && tgt === path[path.length - 1] && this.doorOpen < 0.7) || (!inward && this.vipI === 0 && this.doorOpen < 0.7);
    const dx = tgt.x - g.position.x, dz = tgt.z - g.position.z, d = Math.hypot(dx, dz), sp = blocked ? 0 : 1.25;
    if (d < 0.15) { this.vipI++; return this.vipI >= path.length; }
    if (!blocked) { g.position.x += (dx / d) * sp * dt; g.position.z += (dz / d) * sp * dt; }
    const want = -Math.atan2(dz, dx); let dh = want - g.rotation.y;
    while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI;
    g.rotation.y += dh * Math.min(1, dt * 6);
    g.position.y = this.porchY(this.porchO(g.position.x, g.position.z));
    h.animate(dt, sp);
    return false;
  }
  private swingDoors(dt: number) {
    const po = this.porch;
    if (!po) return;
    if (this.stage !== 'walkIn' && this.stage !== 'walkOut') this.doorWant = 0;
    this.doorOpen += clamp(this.doorWant - this.doorOpen, -dt * 0.45, dt * 0.45);
    const k = this.doorOpen * this.doorOpen * (3 - 2 * this.doorOpen);
    const ang = Math.atan2(-po.uz, po.ux);
    for (const lf of po.leaves) lf.rotation.y = ang + (lf.userData.side as number) * k * 1.45;
  }

  private abandon() {
    for (const c of this.cars) { c.v.keep = false; if (c.v.driver === 'ai') { c.v.setDriver(null); } }
    for (const p of [...this.crew, ...this.pso]) if (!p.dead && p.task) { p.task = null; p.rejoin(this.g.world); }
    this.hideVip();
    this.reset();
  }
  private finish() {
    for (const c of this.cars) { this.g.traffic.remove(c.v); const i = this.g.traffic.vehicles.indexOf(c.v); if (i >= 0) this.g.traffic.vehicles.splice(i, 1); }
    this.reset();
  }
  private reset() {
    this.cars = []; this.crew = []; this.pso = []; this.vip = null; this.flag = null; this.bar = [];
    this.stage = 'idle'; this.doorWant = 0;
  }
}

const VIPS = ['the Prime Minister', 'the Home Minister', 'the Finance Minister', 'the Leader of the Opposition', 'the Defence Minister', 'a Union Minister'];
function pickVip() { return VIPS[Math.floor(Math.random() * VIPS.length)]; }
