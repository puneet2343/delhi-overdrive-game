import * as THREE from 'three';
import { angleDiff, clamp, pick, sampleAt } from './util';
import { Vehicle, VType } from './vehicles';
import type { World, GRef, GEdge } from './world';

const TRAFFIC_MIX: VType[] = ['auto', 'auto', 'auto', 'car', 'car', 'car', 'car', 'bike', 'bike', 'bus', 'erick', 'truck', 'police'];

/** Position + heading of an AI vehicle at distance s along its current edge, in travel direction. */
function edgePose(e: GEdge, forward: boolean, s: number, lane: number) {
  const smp = sampleAt(e.pts, e.cum, forward ? s : e.len - s);
  const dx = forward ? smp.dx : -smp.dx, dz = forward ? smp.dz : -smp.dz;
  // India drives on the left: the driver's left of travel direction (dx,dz) is (dz,-dx).
  return { x: smp.x + dz * lane, z: smp.z - dx * lane, h: Math.atan2(dz, dx) };
}

export class Traffic {
  vehicles: Vehicle[] = [];
  constructor(private world: World, private scene: THREE.Scene, public target = 34) {}

  laneFor(e: GEdge, type: VType) {
    if (e.oneway) return (Math.random() - 0.5) * e.w * 0.45;
    const base = e.w * 0.25;
    return type === 'bike' || type === 'auto' ? base + Math.min(1.2, e.w * 0.08) : base;
  }

  spawnOne(px: number, pz: number, minD: number, maxD: number, type?: VType): Vehicle | null {
    const spot = this.world.randomRoadSpot(px, pz, minD, maxD, Math.random, 0.6);
    if (!spot) return null;
    const t = type ?? pick(TRAFFIC_MIX);
    if ((t === 'bus' || t === 'truck') && spot.edge.w < 8) return null;
    const v = new Vehicle(t);
    const ref: GRef = { edge: spot.edge, forward: spot.forward };
    v.ai = { ref, s: spot.s, lane: this.laneFor(spot.edge, t), target: 0, pushX: 0, pushZ: 0, wait: 0 };
    const pose = edgePose(spot.edge, spot.forward, spot.s, v.ai.lane);
    if (this.vehicles.some((o) => Math.hypot(o.x - pose.x, o.z - pose.z) < 12)) return null;
    v.x = pose.x; v.z = pose.z; v.h = pose.h;
    v.speed = 6;
    v.setDriver(t === 'police' ? 'police' : 'ai');
    if (t === 'police') v.driver = 'ai'; // patrol car: lights steady until it joins a chase
    v.rider.visible = !v.realModel;
    this.vehicles.push(v);
    this.scene.add(v.group);
    return v;
  }

  remove(v: Vehicle) {
    this.scene.remove(v.group);
    // Realistic models share their geometry with every other car of that model: never free it, or those cars vanish.
    const shared = v.realModel ? v.group.children[0] : null;
    v.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      let p: THREE.Object3D | null = m;
      while (p && p !== shared) p = p.parent;
      if (!p) m.geometry.dispose();
    });
    v.dead = true;
  }

  private nextRef(ref: GRef): GRef {
    const nodeId = ref.forward ? ref.edge.b : ref.edge.a;
    const node = this.world.nodes[nodeId];
    const options = node.out.filter((o) => o.edge !== ref.edge);
    if (!options.length) return { edge: ref.edge, forward: !ref.forward }; // dead end: U-turn
    // prefer going roughly straight, avoid tiny service stubs
    const cur = edgePose(ref.edge, ref.forward, ref.edge.len, 0).h;
    const weights = options.map((o) => {
      const h = edgePose(o.edge, o.forward, 0, 0).h;
      const turn = Math.abs(angleDiff(cur, h));
      return (turn < 0.5 ? 3 : turn < 2 ? 1.3 : 0.25) * (o.edge.major ? 1.5 : 1) * (o.edge.len < 15 ? 0.5 : 1);
    });
    let r = Math.random() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < options.length; i++) { r -= weights[i]; if (r <= 0) return options[i]; }
    return options[0];
  }

  /** Move ambient traffic along the road graph. `others` = things to brake for. */
  update(dt: number, px: number, pz: number, obstacles: { x: number; z: number }[], t: number) {
    for (const v of this.vehicles) {
      if (v.dead || !v.ai || v.driver === 'player' || v.driver === 'police') continue;
      const ai = v.ai;
      const e = ai.ref.edge;
      let target = (e.major ? 13 : 9) * (v.type === 'bus' || v.type === 'truck' ? 0.75 : v.type === 'erick' ? 0.6 : v.type === 'auto' ? 0.85 : v.type === 'bike' ? 1.1 : 1);
      if (e.len - ai.s < 18) target = Math.min(target, 7);
      // brake for anything ahead in our lane
      const fx = Math.cos(v.h), fz = Math.sin(v.h);
      let nearest = 40;
      const check = (ox: number, oz: number, rad: number) => {
        const dx = ox - v.x, dz = oz - v.z;
        const ahead = dx * fx + dz * fz;
        if (ahead <= 0 || ahead > 40) return;
        const side = Math.abs(dx * -fz + dz * fx);
        if (side < rad) nearest = Math.min(nearest, ahead);
      };
      for (const o of this.vehicles) if (o !== v && !o.dead) check(o.x, o.z, 2.2);
      for (const o of obstacles) check(o.x, o.z, 2.0);
      const gap = v.spec.halfLen + 3.5;
      if (nearest < 40) target = Math.min(target, Math.max(0, (nearest - gap) * 0.9));
      if (nearest < gap + 1 && t > v.hornUntil + 4 && Math.random() < 0.02) v.hornUntil = t + 0.5;
      v.speed += clamp(target - v.speed, -v.spec.brake * dt, v.spec.accel * dt);
      if (v.speed < 0) v.speed = 0;
      ai.s += v.speed * dt;
      while (ai.s > ai.ref.edge.len) {
        ai.s -= ai.ref.edge.len;
        ai.ref = this.nextRef(ai.ref);
        ai.lane = this.laneFor(ai.ref.edge, v.type);
      }
      const pose = edgePose(ai.ref.edge, ai.ref.forward, ai.s, ai.lane);
      // knocked off line by a crash: ease back
      ai.pushX *= Math.max(0, 1 - dt * 1.2); ai.pushZ *= Math.max(0, 1 - dt * 1.2);
      const nx = pose.x + ai.pushX, nz = pose.z + ai.pushZ;
      v.x += (nx - v.x) * Math.min(1, dt * 10);
      v.z += (nz - v.z) * Math.min(1, dt * 10);
      v.h += angleDiff(v.h, pose.h) * Math.min(1, dt * 6);
      v.setKinematic(Math.cos(v.h) * v.speed, Math.sin(v.h) * v.speed, dt);
      v.y = ai.ref.edge.bridge ? this.world.heightAt(v.x, v.z, v.y) : v.y * 0.8;
    }
    // keep the population around the player
    for (const v of this.vehicles) {
      if (v.dead || v.driver === 'player') continue;
      const d = Math.hypot(v.x - px, v.z - pz);
      if (d > 520 && v.driver !== 'police') this.remove(v);
      else if (!v.driver && d > 400) this.remove(v); // parked/abandoned far away
    }
    this.vehicles = this.vehicles.filter((v) => !v.dead);
    const ambient = this.vehicles.filter((v) => v.ai && v.driver === 'ai').length;
    for (let i = 0; i < 3 && ambient + i < this.target; i++) this.spawnOne(px, pz, 160, 380);
  }

  /** Fill the streets at start (closer spawns allowed). */
  populate(px: number, pz: number) {
    for (let i = 0; i < this.target * 4 && this.vehicles.length < this.target; i++) this.spawnOne(px, pz, 25, 330);
  }
}

/* ------------------------------------------------------------------ police */

export class Police {
  stars = 0;
  evadeT = 0;
  bustT = 0;
  chasers: Vehicle[] = [];
  private pathTimer = 0;

  constructor(private world: World, private traffic: Traffic) {}

  addStar(n = 1) {
    this.stars = Math.min(5, this.stars + n);
    this.evadeT = 0;
  }

  clear() {
    this.stars = 0;
    for (const v of this.chasers) { v.setDriver('ai'); v.driver = null; }
    this.chasers = [];
  }

  nearestCop(x: number, z: number) {
    let best = Infinity;
    for (const v of this.traffic.vehicles) if (!v.dead && v.type === 'police' && v.driver !== 'player') best = Math.min(best, Math.hypot(v.x - x, v.z - z));
    return best;
  }

  /** A* over the road graph from the node nearest a to the node nearest b. */
  route(ax: number, az: number, bx: number, bz: number): { x: number; z: number }[] {
    const nodes = this.world.nodes;
    const near = (x: number, z: number) => {
      let best = -1, bd = Infinity;
      for (const n of nodes) {
        if (!n.out.length) continue;
        const d = Math.abs(n.x - x) + Math.abs(n.z - z);
        if (d < bd) { bd = d; best = n.id; }
      }
      return best;
    };
    const s = near(ax, az), g = near(bx, bz);
    if (s < 0 || g < 0) return [];
    const gx = nodes[g].x, gz = nodes[g].z;
    const open = new Map<number, number>([[s, 0]]);
    const cost = new Map<number, number>([[s, 0]]);
    const from = new Map<number, number>();
    let guard = 0;
    while (open.size && guard++ < 6000) {
      let cur = -1, cf = Infinity;
      for (const [id, f] of open) if (f < cf) { cf = f; cur = id; }
      if (cur === g) break;
      open.delete(cur);
      for (const ref of nodes[cur].out) {
        const nb = ref.forward ? ref.edge.b : ref.edge.a;
        const c = cost.get(cur)! + ref.edge.len;
        if (c < (cost.get(nb) ?? Infinity)) {
          cost.set(nb, c); from.set(nb, cur);
          open.set(nb, c + Math.hypot(nodes[nb].x - gx, nodes[nb].z - gz));
        }
      }
    }
    const path: { x: number; z: number }[] = [];
    let c = g;
    while (c !== undefined && c !== s && path.length < 400) { path.unshift({ x: nodes[c].x, z: nodes[c].z }); c = from.get(c)!; }
    return path;
  }

  update(dt: number, px: number, pz: number, playerSpeed: number, t: number): 'busted' | 'evaded' | null {
    const world = this.world;
    if (this.stars === 0) { this.bustT = 0; return null; }
    // recruit nearby patrol cars, spawn more as the stars grow
    const want = Math.min(1 + this.stars, 5);
    for (const v of this.traffic.vehicles) {
      if (this.chasers.length >= want) break;
      if (v.type === 'police' && !v.dead && !this.chasers.includes(v) && v.driver !== 'player' && Math.hypot(v.x - px, v.z - pz) < 300) {
        v.setDriver('police'); v.ai = null; this.chasers.push(v);
      }
    }
    this.chasers = this.chasers.filter((v) => !v.dead && v.driver === 'police');
    if (this.chasers.length < want && Math.random() < dt * 0.8) {
      const v = this.traffic.spawnOne(px, pz, 140, 260, 'police');
      if (v) { v.setDriver('police'); v.ai = null; this.chasers.push(v); }
    }
    this.pathTimer -= dt;
    const replan = this.pathTimer <= 0;
    if (replan) this.pathTimer = 1.2;
    let closest = Infinity;
    for (const v of this.chasers) {
      const d = Math.hypot(px - v.x, pz - v.z);
      closest = Math.min(closest, d);
      if (d > 650) { this.traffic.remove(v); continue; }
      // direct pursuit when close or in clear line, else follow the road route
      let tx = px, tz = pz;
      const clear = d < 45 || this.lineClear(v.x, v.z, px, pz);
      if (!clear) {
        if (replan || !v.path.length) v.path = this.route(v.x, v.z, px, pz);
        while (v.path.length && Math.hypot(v.path[0].x - v.x, v.path[0].z - v.z) < 12) v.path.shift();
        if (v.path.length) { tx = v.path[0].x; tz = v.path[0].z; }
      }
      const want = Math.atan2(tz - v.z, tx - v.x);
      const diff = angleDiff(v.h, want);
      let throttle = 1, brake = 0, steer = clamp(diff * 2.2, -1, 1);
      if (d < 9) { throttle = 0; brake = 1; }
      else if (Math.abs(diff) > 1.6 && v.speed > 12) { throttle = 0; brake = 0.6; }
      // unstick: reverse for a moment
      if (Math.abs(v.speed) < 1 && d > 10) v.stuckT += dt; else v.stuckT = 0;
      if (v.stuckT > 1.4) { v.reverseT = 1.1; v.stuckT = 0; }
      if (v.reverseT > 0) { v.reverseT -= dt; throttle = 0; brake = 1; steer = -steer; }
      v.drive(dt, throttle, brake, steer, false, world);
    }
    // bust when a cop is right next to a (nearly) stopped player
    if (closest < 8 && playerSpeed < 2.2) {
      this.bustT += dt;
      if (this.bustT > 2.2) { this.bustT = 0; return 'busted'; }
    } else this.bustT = Math.max(0, this.bustT - dt);
    // evade when no cop is close
    if (closest > 150) {
      this.evadeT += dt;
      if (this.evadeT > 7 + this.stars * 2) { this.evadeT = 0; this.clear(); return 'evaded'; }
    } else this.evadeT = 0;
    void t;
    return null;
  }

  private lineClear(ax: number, az: number, bx: number, bz: number) {
    const d = Math.hypot(bx - ax, bz - az);
    const n = Math.ceil(d / 12);
    for (let i = 1; i < n; i++) {
      const f = i / n;
      if (this.world.solidAt(ax + (bx - ax) * f, az + (bz - az) * f, 1)) return false;
    }
    return true;
  }
}
