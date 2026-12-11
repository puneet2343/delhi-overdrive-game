import * as THREE from 'three';
import { angleDiff, clamp, pick, sampleAt } from './util';
import { Vehicle, VType } from './vehicles';
import { forceModel } from './models';
import type { World, GRef, GEdge } from './world';

/** Luxury cars (Range Rover, Rolls-Royce, G-Class, S-Class, 7 Series, Urus), supercars, police, delivery / bike-taxi riders. */
const TRAFFIC_MIX: VType[] = ['car', 'car', 'car', 'car', 'car', 'car', 'car', 'car', 'sport', 'sport', 'police', 'bike', 'bike', 'bike'];

/** Position + heading of an AI vehicle at distance s along its current edge, in travel direction. */
export function edgePose(e: GEdge, forward: boolean, s: number, lane: number) {
  const smp = sampleAt(e.pts, e.cum, forward ? s : e.len - s);
  const dx = forward ? smp.dx : -smp.dx, dz = forward ? smp.dz : -smp.dz;
  // India drives on the left: the driver's left of travel direction (dx,dz) is (dz,-dx).
  return { x: smp.x + dz * lane, z: smp.z - dx * lane, h: Math.atan2(dz, dx) };
}

export class Traffic {
  vehicles: Vehicle[] = [];
  /** set by the game: true when (x, z) is out of the player's sight (behind the camera, behind a building or far
      off). New traffic and police only appear there, so nothing pops into view. */
  hiddenAt: ((x: number, z: number) => boolean) | null = null;
  constructor(private world: World, private scene: THREE.Scene, public target = 34) {}

  laneFor(e: GEdge, type: VType) {
    if (e.oneway) return (Math.random() - 0.5) * e.w * 0.45;
    const base = e.w * 0.25;
    return type === 'bike' || type === 'auto' ? base + Math.min(1.2, e.w * 0.08) : base;
  }

  spawnOne(px: number, pz: number, minD: number, maxD: number, type?: VType, unseen = false, gap = 12): Vehicle | null {
    const spot = this.world.randomRoadSpot(px, pz, minD, maxD, Math.random, 0.6);
    if (!spot) return null;
    const t = type ?? pick(TRAFFIC_MIX);
    if ((t === 'bus' || t === 'truck') && spot.edge.w < 8) return null;
    // app cabs (Ola / Uber) are everyday sedans, like the real ones
    const cab = t === 'car' && Math.random() < 0.24;
    if (cab) forceModel(pick(['ciaz', 'ciaz', 'wagonr', 'polo']));
    const v = new Vehicle(t);
    const ref: GRef = { edge: spot.edge, forward: spot.forward };
    v.ai = { ref, s: spot.s, lane: this.laneFor(spot.edge, t), target: 0, pushX: 0, pushZ: 0, wait: 0 };
    const pose = edgePose(spot.edge, spot.forward, spot.s, v.ai.lane);
    if (this.vehicles.some((o) => Math.hypot(o.x - pose.x, o.z - pose.z) < (o.type === 'police' && t === 'police' ? gap : 12))) return null;
    if (unseen && this.hiddenAt && !this.hiddenAt(pose.x, pose.z)) return null;
    v.x = pose.x; v.z = pose.z; v.h = pose.h;
    v.speed = 6;
    v.setDriver(t === 'police' ? 'police' : 'ai');
    if (t === 'police') { v.driver = 'ai'; v.crewDress = 'police'; } // patrol car: lights steady until it joins a chase
    // delivery partners and bike taxis on two wheels; some cars are app cabs
    if (t === 'bike') v.setLivery(pick(['zomato', 'zomato', 'swiggy', 'swiggy', 'rapido'] as const));
    else if (cab && ['ciaz', 'wagonr', 'polo'].includes(v.model)) v.setLivery(pick(['ola', 'uber'] as const));
    v.rider.visible = !v.realModel;
    this.vehicles.push(v);
    this.scene.add(v.group);
    return v;
  }

  remove(v: Vehicle) {
    this.scene.remove(v.group);
    // Realistic vehicles and seated drivers share geometry with their templates: never free it, or every
    // other car / person of that model vanishes. Only the vehicle's own built meshes are freed.
    const free = (o: THREE.Object3D) => {
      if (o.userData.shared) {   // shared model: only free what this car made its own (dents, cracked glass)
        o.traverse((c) => {
          const m = c as THREE.Mesh;
          if (m.userData.ownGeo) {
            // only the dented positions are this car's: unhook the shared parts first, so freeing this copy doesn't
            // throw away (and force a re-upload of) the model's normals / UVs / index
            const g = m.geometry;
            for (const n of Object.keys(g.attributes)) if (n !== 'position') g.deleteAttribute(n);
            g.setIndex(null);
            g.dispose();
          }
          if (m.userData.cracked) (m.material as THREE.Material).dispose();
        });
        return;
      }
      const m = o as THREE.Mesh;
      if (m.isMesh) m.geometry.dispose();
      for (const c of o.children) free(c);
    };
    free(v.group);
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
      // nobody at the wheel (crew got out, driver shot / pulled out): it stays put, never drives itself
      if (v.dead || !v.ai || !v.driver || v.driver === 'player' || v.driver === 'police') continue;
      const ai = v.ai;
      const e = ai.ref.edge;
      const ag = v.aggr;
      let target = (e.major ? 13 : 9) * (v.type === 'bus' || v.type === 'truck' ? 0.75 : v.type === 'erick' ? 0.6 : v.type === 'auto' ? 0.85 : v.type === 'bike' ? 1.1 : v.type === 'sport' ? 1.3 : 1) * (1 + 0.35 * ag);
      // plan the junction ahead and brake for the corner: the sharper the turn, the slower
      if (!ai.next && e.len - ai.s < 40) {
        ai.next = this.nextRef(ai.ref);
        ai.nextLane = this.laneFor(ai.next.edge, v.type);
        const hOut = edgePose(e, ai.ref.forward, e.len, 0).h, hIn = edgePose(ai.next.edge, ai.next.forward, 0, 0).h;
        ai.turn = Math.abs(angleDiff(hOut, hIn));
        ai.turnSign = Math.sign(angleDiff(hOut, hIn));
      }
      if (ai.next) {
        const turn = ai.turn ?? 0, left = e.len - ai.s;
        const corner = (turn > 2.6 ? 3 : turn > 1.2 ? 5.5 : turn > 0.5 ? 8 : 30) * (1 + 0.3 * ag);
        // v^2 = vc^2 + 2 a d: be at corner speed when reaching the junction
        target = Math.min(target, Math.sqrt(corner * corner + 2 * 3.2 * Math.max(0, left - 3)));
      }
      // scared (gunfire nearby): floor it (no horn: honking is only for a player blocking the road)
      if (v.panicT > 0) { v.panicT -= dt; target *= 1.8; }
      if (v.flatCount) target *= 0.45;   // limping along on a flat
      // pulling over (police check, errand, pick-up): ease to the kerb and stop; then ease back out
      if (ai.hold) { ai.pull = Math.min(1, (ai.pull ?? 0) + dt * 0.7 * Math.min(1, v.speed / 3 + 0.3)); target = Math.min(target, ai.pull < 0.9 ? 5 : 0); }
      else if (ai.pull) ai.pull = Math.max(0, ai.pull - dt * 0.5);
      if (ai.stop) target = 0;
      // brake for anything ahead in our lane
      const fx = Math.cos(v.h), fz = Math.sin(v.h);
      let nearest = 40;
      // gridlock breaker: stuck a while with nothing official holding us → creep for a few seconds
      if (v.speed < 0.3 && !ai.hold && !ai.stop) ai.stuckT = (ai.stuckT ?? 0) + dt; else ai.stuckT = 0;
      v.jamT = v.speed < 0.5 && !ai.hold && !ai.stop ? v.jamT + dt : 0;
      if ((ai.stuckT ?? 0) > 5) { ai.stuckT = 0; ai.creepT = 4; }
      const creep = (ai.creepT ?? 0) > 0;
      if (creep) ai.creepT! -= dt;
      const check = (ox: number, oz: number, rad: number, oh?: number) => {
        const dx = ox - v.x, dz = oz - v.z;
        const ahead = dx * fx + dz * fz;
        if (ahead <= 0 || ahead > 40) return;
        const side = Math.abs(dx * -fz + dz * fx);
        if (creep && oh !== undefined && (Math.abs(angleDiff(v.h, oh)) > 0.6 || side > 1.1) && ahead > v.spec.halfLen + 0.6) return;
        if (side < rad) nearest = Math.min(nearest, creep && oh !== undefined ? ahead + 1.2 : ahead);
      };
      // a car parked at the kerb (errand, pick-up, abandoned): steer round it if the road has room, else wait
      let dodge = 0;
      const lx = Math.sin(v.h), lz = -Math.cos(v.h);
      for (const o of this.vehicles) {
        if (o === v || o.dead) continue;
        const parked = (o.ai?.hold && (o.ai.pull ?? 0) > 0.5) || (!o.driver && Math.hypot(o.vx, o.vz) < 0.5);
        if (parked && v.type !== 'bus') {
          const dx = o.x - v.x, dz = o.z - v.z, ahead = dx * fx + dz * fz, lat = dx * lx + dz * lz;
          if (ahead > 0 && ahead < 30 && lat > -1.2 && lat < 2.6) {
            const need = (ai.dodge ?? 0) + (2.6 - lat);
            const laneNow = ai.lane - need, room = ai.ref.edge.oneway ? -ai.ref.edge.w / 2 + 1.3 : 0.6;
            if (laneNow >= room) { dodge = Math.max(dodge, need); if (lat < 1.7) check(o.x, o.z, 2.2, o.h); continue; }
          }
        }
        check(o.x, o.z, 2.2, o.h);
      }
      ai.dodge = (ai.dodge ?? 0) + clamp(dodge - (ai.dodge ?? 0), -dt * 0.9, dt * 1.4);
      const before = nearest;
      check(px, pz, 2.0);
      const blockedByPlayer = nearest < before;
      for (const o of obstacles) check(o.x, o.z, 2.0);
      // don't block the junction: if the road we turn into is jammed at its start, wait before the line
      if (ai.next && e.len - ai.s < 14) {
        const nx = ai.next;
        for (const o of this.vehicles) if (o !== v && !o.dead && o.ai && o.ai.ref.edge === nx.edge && o.ai.ref.forward === nx.forward && o.ai.s < 7 && o.speed < 1) {
          target = Math.min(target, Math.max(0, (e.len - ai.s - 3) * 0.8)); break;
        }
      }
      const gap = v.spec.halfLen + 3.5 - 1.8 * ag;   // aggressive drivers tailgate
      if (nearest < 40) target = Math.min(target, Math.max(0, (nearest - gap) * (0.9 + 0.4 * ag)));
      // one short honk only when YOU block the road for a while (no random honking)
      if (blockedByPlayer && nearest < gap + 1.5) { ai.honkT = (ai.honkT ?? 0) + dt; if (ai.honkT > 4 && ai.honkT - dt <= 4) v.hornUntil = t + 0.35; } else ai.honkT = 0;
      // smooth speed changes: gentle for calm drivers, hard on the pedals for aggressive ones
      v.braking = target < v.speed - 0.4 || (v.speed < 0.3 && target < 0.5);
      // indicate before a turn at the junction ahead (and through it)
      v.indicator = ai.next && (ai.turn ?? 0) > 0.5 && ai.ref.edge.len - ai.s < 35 ? (ai.turnSign ?? 0) : (ai.prev && ai.s < 6 ? v.indicator : 0);
      v.speed += clamp(target - v.speed, -v.spec.brake * (0.6 + 0.4 * ag) * dt, v.spec.accel * (0.55 + 0.6 * ag) * dt);
      if (v.speed < 0) v.speed = 0;
      ai.s += v.speed * dt;
      while (ai.s > ai.ref.edge.len) {
        ai.s -= ai.ref.edge.len;
        ai.prev = ai.ref; ai.prevLane = ai.lane;
        ai.ref = ai.next ?? this.nextRef(ai.ref);
        ai.lane = ai.next ? ai.nextLane! : this.laneFor(ai.ref.edge, v.type);
        ai.next = undefined;
      }
      // corners: a curve from a few metres before the junction to a few metres after it (no snapping)
      const kerb = ai.pull ? (ai.ref.edge.w / 2 - (v.type === 'bike' ? 0.8 : 1.25)) : 0;
      let pose = edgePose(ai.ref.edge, ai.ref.forward, ai.s, (ai.pull ? ai.lane + (kerb - ai.lane) * ai.pull : ai.lane) - (ai.dodge ?? 0));
      const cr = (a: GEdge, b: GEdge) => Math.min(8, a.len / 3, b.len / 3);
      const curve = (A: GRef, la: number, B: GRef, lb: number, u: number, R: number) => {
        const p0 = edgePose(A.edge, A.forward, A.edge.len - R, la), p1 = edgePose(A.edge, A.forward, A.edge.len, (la + lb) / 2), p2 = edgePose(B.edge, B.forward, R, lb);
        const a = (1 - u) * (1 - u), b = 2 * u * (1 - u), c = u * u;
        const dx = 2 * (1 - u) * (p1.x - p0.x) + 2 * u * (p2.x - p1.x), dz = 2 * (1 - u) * (p1.z - p0.z) + 2 * u * (p2.z - p1.z);
        return { x: a * p0.x + b * p1.x + c * p2.x, z: a * p0.z + b * p1.z + c * p2.z, h: Math.atan2(dz, dx) };
      };
      if (ai.next && ai.next.edge !== ai.ref.edge) {
        const R = cr(ai.ref.edge, ai.next.edge), left = ai.ref.edge.len - ai.s;
        if (left < R) pose = curve(ai.ref, ai.lane, ai.next, ai.nextLane!, (R - left) / (2 * R), R);
      } else if (ai.prev && ai.prev.edge !== ai.ref.edge) {
        const R = cr(ai.prev.edge, ai.ref.edge);
        if (ai.s < R) pose = curve(ai.prev, ai.prevLane!, ai.ref, ai.lane, 0.5 + ai.s / (2 * R), R);
      }
      // knocked off line by a crash: ease back
      ai.pushX *= Math.max(0, 1 - dt * 1.2); ai.pushZ *= Math.max(0, 1 - dt * 1.2);
      const nx = pose.x + ai.pushX, nz = pose.z + ai.pushZ;
      v.x += (nx - v.x) * Math.min(1, dt * 10);
      v.z += (nz - v.z) * Math.min(1, dt * 10);
      v.h += angleDiff(v.h, pose.h) * Math.min(1, dt * 6);
      v.setKinematic(Math.cos(v.h) * v.speed, Math.sin(v.h) * v.speed, dt);
      v.y = ai.ref.edge.bridge ? this.world.heightAt(v.x, v.z, v.y) : 0.08 + (v.y - 0.08) * 0.8;
    }
    // keep the population around the player
    for (const v of this.vehicles) {
      if (v.dead || v.driver === 'player') continue;
      const d = Math.hypot(v.x - px, v.z - pz);
      if (v.keep) continue;
      if (d > 520 && v.driver !== 'police') this.remove(v);
      // hopelessly stuck well away from you: quietly taken off the road (fresh traffic comes in elsewhere)
      else if (v.ai && v.driver === 'ai' && v.jamT > 14 && d > 70) this.remove(v);
      else if (!v.driver && d > 400) this.remove(v); // parked/abandoned far away
    }
    this.vehicles = this.vehicles.filter((v) => !v.dead);
    const ambient = this.vehicles.filter((v) => v.ai && v.driver === 'ai').length;
    for (let i = 0; i < 3 && ambient + i < this.target; i++) this.spawnOne(px, pz, 160, 380, undefined, true);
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
  /** each chaser's best distance to you lately and how long since it last got closer */
  private progress = new WeakMap<Vehicle, { d: number; t: number }>();

  constructor(private world: World, private traffic: Traffic) {}

  /** Seconds until the police turn up (someone has to call them first). Longer early in the game. */
  respondT = 0;
  playTime = 0;
  /** time the police have been out looking (s) */
  huntT = 0;
  addStar(n = 1) {
    const was = this.stars;
    this.stars = Math.min(5, this.stars + n);
    this.evadeT = 0;
    // response time: 45 s for 1 star early in the game (28 s later), shorter for more stars (5 stars ~ 1/3 of it);
    // a jump in stars while the call is going through only shortens the wait to that level's time, never to ~0
    const base = this.playTime < 240 ? 45 : 28;   // first minutes: let people enjoy the city
    const wait = base / Math.pow(this.stars, 0.7);
    if (was === 0 && this.stars > 0) { this.respondT = wait; this.huntT = 0; }
    else if (this.respondT > 0) this.respondT = Math.min(this.respondT, wait);
  }

  /** police cars done with the chase: taken away once nobody can see them (never vanish in front of you) */
  leaving: Vehicle[] = [];
  clear() {
    this.stars = 0;
    // a car with its crew out stays put: the officers walk back and get in first (the game runs that)
    for (const v of this.chasers) { if (!v.deployed) { v.setDriver('ai'); v.driver = null; } this.leaving.push(v); }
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
    this.playTime += dt;
    if (this.stars === 0) { this.bustT = 0; return null; }
    this.respondT -= dt;
    // recruit patrol cars, spawn more as the stars grow -- only once the call has gone through
    // (a patrol car that saw it happen, very close, reacts after a few seconds)
    const want = Math.min(this.stars, 4);
    for (const v of this.traffic.vehicles) {
      if (this.chasers.length >= want) break;
      const dd = Math.hypot(v.x - px, v.z - pz);
      if (this.respondT > 0 && !(dd < 45 && this.respondT < this.stars * 12)) continue;
      if (v.type === 'police' && !v.dead && !this.chasers.includes(v) && v.driver !== 'player' && dd < 300) {
        v.setDriver('police'); v.ai = null; this.chasers.push(v);
      }
    }
    this.chasers = this.chasers.filter((v) => !v.dead && v.driver === 'police');
    if (this.respondT <= 0) this.huntT += dt;
    if (this.respondT <= 0 && this.chasers.length < want && Math.random() < dt * (this.chasers.length ? 0.35 : 1.5)) {
      // they come from somewhere: a road out of your sight, a fair way off, never on top of another police car
      const v = this.traffic.spawnOne(px, pz, this.chasers.length ? 150 : 120, this.chasers.length ? 280 : 300, 'police', true, 70);
      if (v) {
        // only from a road that actually leads to you (some service roads are cut off from the rest)
        const path = this.route(v.x, v.z, px, pz);
        const last = path[path.length - 1];
        if (!path.length || Math.hypot(last.x - px, last.z - pz) > 80) this.traffic.remove(v);
        else { v.setDriver('police'); v.ai = null; v.path = path; this.chasers.push(v); this.progress.set(v, { d: Math.hypot(v.x - px, v.z - pz), t: 0 }); }
      }
    }
    this.pathTimer -= dt;
    const replan = this.pathTimer <= 0;
    if (replan) this.pathTimer = 1.2;
    let closest = Infinity, n = 0;
    const onFoot = playerSpeed >= 99;
    for (const v of this.chasers) {
      const d = Math.hypot(px - v.x, pz - v.z);
      closest = Math.min(closest, d);
      if (d > 650) { this.traffic.remove(v); continue; }
      // no headway for 18 s (wedged somewhere) and out of your sight: taken off; a fresh car comes instead
      const pr = this.progress.get(v) ?? { d, t: 0 };
      if (v.deployed || d < pr.d - 15) { pr.d = d; pr.t = 0; } else pr.t += dt;
      this.progress.set(v, pr);
      if (pr.t > 18 && d > 60 && this.traffic.hiddenAt?.(v.x, v.z)) { this.traffic.remove(v); v.dead = true; continue; }
      if (v.deployed) { v.drive(dt, 0, 1, 0, false, world, true); n++; continue; }   // parked, officers out
      // a suspect on foot: each car pulls up at its own distance and a little to one side (they don't stack up
      // in one spot or drive into you); a suspect in a car is followed close
      if (onFoot && d < 90) {
        const side = n % 2 ? 1 : -1, ox = -(pz - v.z) / (d || 1), oz = (px - v.x) / (d || 1);
        const k = Math.min(1, d / 40) * (3 + n * 2) * side;
        this.pursue(v, px + ox * k, pz + oz * k, dt, replan, false, 15 + n * 6);
      } else this.pursue(v, px, pz, dt, replan);
      n++;
    }
    // bust when a cop is right next to a (nearly) stopped player
    if (closest < 8 && playerSpeed < 2.2) {
      this.bustT += dt;
      if (this.bustT > 3.5) { this.bustT = 0; return 'busted'; }
    } else this.bustT = Math.max(0, this.bustT - dt);
    // evade when no cop is close (once they have had time to get here)
    if (closest > 150 && ((this.respondT <= 0 && this.huntT > 25) || (this.respondT > 0 && this.stars <= 1))) {
      this.evadeT += dt;
      if (this.evadeT > (this.respondT > 0 ? 14 : 8 + this.stars * 2)) { this.evadeT = 0; this.clear(); return 'evaded'; }
    } else this.evadeT = 0;
    void t;
    return null;
  }

  /** Drive a free vehicle after a target: straight at it when close / in view, else along the road route. */
  pursue(v: Vehicle, px: number, pz: number, dt: number, replan: boolean, ram = false, stopAt = 13) {
    const world = this.world;
    {
      const d = Math.hypot(px - v.x, pz - v.z);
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
      // police keep their distance (no ramming): ease off, then a firm stop at `stopAt` m
      const vsp = Math.hypot(v.vx, v.vz), sd = stopAt + (vsp * vsp) / (2 * v.spec.brake * 0.8);   // stopping distance
      if (!ram && d < sd) { throttle = 0; brake = 1; }
      else if (!ram && d < sd + 17) throttle = (d - sd) / 17;
      else {
        // slow for the turn ahead: tight turns at walking pace, gentle bends at speed (tyres have limits now)
        const turnSp = 8 + 36 * Math.max(0, 1 - Math.abs(diff) / 1.1);
        if (v.speed > turnSp + 2) { throttle = 0; brake = Math.min(1, (v.speed - turnSp) / 8); }
      }
      // unstick: reverse for a moment
      if (Math.abs(v.speed) < 1 && d > 10) v.stuckT += dt; else v.stuckT = 0;
      if (v.stuckT > 1.4) { v.reverseT = 1.1; v.stuckT = 0; }
      if (v.reverseT > 0) { v.reverseT -= dt; throttle = 0; brake = 1; steer = -steer; }
      v.drive(dt, throttle, brake, steer, false, world);
    }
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
