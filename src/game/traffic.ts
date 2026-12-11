import * as THREE from 'three';
import { angleDiff, clamp, pick, sampleAt } from './util';
import { Vehicle, VType } from './vehicles';
import { forceModel } from './models';
import type { World, GRef, GEdge } from './world';

/** Luxury cars (Range Rover, Rolls-Royce, G-Class, S-Class, 7 Series, Urus), supercars, police, delivery / bike-taxi riders. */
const TRAFFIC_MIX: VType[] = ['car', 'car', 'car', 'car', 'car', 'car', 'car', 'car', 'sport', 'sport', 'police', 'bike', 'bike', 'bike', 'auto', 'auto', 'auto', 'bus'];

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
  private trimT = 3;
  /** set by the game: true for a car somebody is on the way to (left alone by the parked-car trim) */
  claimed: ((v: Vehicle) => boolean) | null = null;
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
    if ((t === 'bus' || t === 'truck') && (spot.edge.w < 8 || this.deadEnd({ edge: spot.edge, forward: spot.forward }, 4))) return null;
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

  /** Every way on from the end of this road runs into a dead end within a few roads (so it ends in a U-turn). */
  private deadEnd(ref: GRef, depth: number): boolean {
    const node = this.world.nodes[ref.forward ? ref.edge.b : ref.edge.a];
    const options = node.out.filter((o) => o.edge !== ref.edge);
    if (!options.length) return true;
    if (depth <= 0) return false;
    return options.every((o) => this.deadEnd(o, depth - 1));
  }

  private nextRef(ref: GRef, type?: VType): GRef {
    const nodeId = ref.forward ? ref.edge.b : ref.edge.a;
    const node = this.world.nodes[nodeId];
    const options = node.out.filter((o) => o.edge !== ref.edge);
    if (!options.length) return { edge: ref.edge, forward: !ref.forward }; // dead end: U-turn
    // prefer going roughly straight, avoid tiny service stubs
    const cur = edgePose(ref.edge, ref.forward, ref.edge.len, 0).h;
    // a bus or truck cannot swing round in a street: it keeps off roads that end in a dead end and off hairpins,
    // as long as there is another way
    const long = type === 'bus' || type === 'truck';
    const weights = options.map((o) => {
      const h = edgePose(o.edge, o.forward, 0, 0).h;
      const turn = Math.abs(angleDiff(cur, h));
      const w = (turn < 0.5 ? 3 : turn < 2 ? 1.3 : 0.25) * (o.edge.major ? 1.5 : 1) * (o.edge.len < 15 ? 0.5 : 1);
      return long && (turn >= 2 || this.deadEnd(o, 4)) ? w * 1e-4 : w;
    });
    let r = Math.random() * weights.reduce((a, b) => a + b, 0);
    for (let i = 0; i < options.length; i++) { r -= weights[i]; if (r <= 0) return options[i]; }
    return options[0];
  }

  /** Point and heading of an AI car's lane at distance s along its current road (past the end: into the next one),
   *  following the curve it takes through a junction (a few metres either side of it, no snapping). */
  lanePose(ai: NonNullable<Vehicle['ai']>, s: number, laneNow: number): { x: number; z: number; h: number } {
    const e = ai.ref.edge;
    const cr = (a: GEdge, b: GEdge) => Math.min(8, a.len / 3, b.len / 3);
    const curve = (A: GRef, la: number, B: GRef, lb: number, u: number, R: number) => {
      const p0 = edgePose(A.edge, A.forward, A.edge.len - R, la), p1 = edgePose(A.edge, A.forward, A.edge.len, (la + lb) / 2), p2 = edgePose(B.edge, B.forward, R, lb);
      const a = (1 - u) * (1 - u), b = 2 * u * (1 - u), c = u * u;
      const dx = 2 * (1 - u) * (p1.x - p0.x) + 2 * u * (p2.x - p1.x), dz = 2 * (1 - u) * (p1.z - p0.z) + 2 * u * (p2.z - p1.z);
      return { x: a * p0.x + b * p1.x + c * p2.x, z: a * p0.z + b * p1.z + c * p2.z, h: Math.atan2(dz, dx) };
    };
    if (s > e.len && ai.next && ai.next.edge !== e) {
      const nx = ai.next, s2 = s - e.len, R = cr(e, nx.edge);
      if (s2 < R) return curve(ai.ref, ai.lane, nx, ai.nextLane!, 0.5 + s2 / (2 * R), R);
      return edgePose(nx.edge, nx.forward, Math.min(s2, nx.edge.len), ai.nextLane!);
    }
    s = Math.min(s, e.len);
    if (ai.next && ai.next.edge !== e) {
      const R = cr(e, ai.next.edge), left = e.len - s;
      if (left < R) return curve(ai.ref, ai.lane, ai.next, ai.nextLane!, (R - left) / (2 * R), R);
    }
    if (ai.prev && ai.prev.edge !== e) {
      const R = cr(ai.prev.edge, e);
      if (s < R) return curve(ai.prev, ai.prevLane!, ai.ref, ai.lane, 0.5 + s / (2 * R), R);
    }
    return edgePose(e, ai.ref.forward, s, laneNow);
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
        ai.next = this.nextRef(ai.ref, v.type);
        ai.nextLane = this.laneFor(ai.next.edge, v.type);
        const hOut = edgePose(e, ai.ref.forward, e.len, 0).h, hIn = edgePose(ai.next.edge, ai.next.forward, 0, 0).h;
        ai.turn = Math.abs(angleDiff(hOut, hIn));
        ai.turnSign = Math.sign(angleDiff(hOut, hIn));
      }
      if (ai.next) {
        const turn = ai.turn ?? 0, left = e.len - ai.s;
        // a long bus or truck sweeps a much wider arc on the same steering lock: it crawls round a tight corner
        const long = v.type === 'bus' || v.type === 'truck' ? (turn > 1.2 ? 0.5 : turn > 0.5 ? 0.7 : 1) : 1;
        const corner = (turn > 2.6 ? 3 : turn > 1.2 ? 5.5 : turn > 0.5 ? 8 : 30) * (1 + 0.3 * ag) * long;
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
      v.braking = target < v.speed - 0.4 || (v.speed < 0.3 && target < 0.5);
      // indicate before a turn at the junction ahead (and through it)
      v.indicator = ai.next && (ai.turn ?? 0) > 0.5 && ai.ref.edge.len - ai.s < 35 ? (ai.turnSign ?? 0) : (ai.prev && ai.s < 6 ? v.indicator : 0);
      // where the lane goes: this road, the curve through the junction, the next road
      const kerb = ai.pull ? (ai.ref.edge.w / 2 - (v.type === 'bike' ? 0.8 : 1.25)) : 0;
      const laneNow = (ai.pull ? ai.lane + (kerb - ai.lane) * ai.pull : ai.lane) - (ai.dodge ?? 0);
      const poseAt = (s: number) => this.lanePose(ai, s, laneNow);
      if (Vehicle.near(v)) {
        /* Near the camera the car really drives: the driver looks a little way up the lane (further the faster) and
           steers for that point (pure pursuit from the rear axle), and works the pedals to hold the speed the road
           ahead allows. The physics (the same as the player's car) moves it: wheels, suspension, body roll and
           crashes all follow from what it actually does. Knocked off line, it steers back on its own. */
        v.kinematic = false;
        if (!ai.next && e.len - ai.s < 30) { ai.next = this.nextRef(ai.ref, v.type); ai.nextLane = this.laneFor(ai.next.edge, v.type); }
        const sp = v.speed, s = v.spec;
        const rearX = v.x - Math.cos(v.h) * s.wheelbase * s.front, rearZ = v.z - Math.sin(v.h) * s.wheelbase * s.front;
        // (a long vehicle looks further ahead: its slow steering cannot chase a point just past its own nose)
        const Ld = clamp(3.5 + sp * 0.42, 4.5, 15) + Math.max(0, s.wheelbase - 3) * 0.9;
        const tp = poseAt(ai.s + Ld);
        const ang = angleDiff(v.h, Math.atan2(tp.z - rearZ, tp.x - rearX)), dist = Math.max(2, Math.hypot(tp.x - rearX, tp.z - rearZ));
        const delta = Math.atan((2 * s.wheelbase * Math.sin(ang)) / dist);
        const lockNow = Math.min(s.steer, (s.wheelbase * s.mu * 9.8) / Math.max(1, sp * sp) + 0.12);
        let steer = clamp(delta / lockNow, -1, 1);
        // the lane goes back the way it came (a U-turn at a dead end or a gap in the divider) or the car has been
        // knocked round: the point to follow is behind it. Swing round slowly on full lock (to the right, across
        // the road, as Indian drivers do); if a kerb or a wall is in the way, the back-out below makes it a
        // three-point turn.
        const behind = Math.abs(ang) > 1.75;
        // (positive steer turns right; the side chosen is kept until it faces the lane, so it never dithers)
        if (behind) { ai.turnDir ??= Math.abs(ang) > 2.9 ? 1 : Math.sign(ang); steer = ai.turnDir; target = Math.min(target, 2.2); }
        else if (Math.abs(ang) < 1.2) ai.turnDir = undefined;
        if (ai.turnDir !== undefined && !behind) steer = ai.turnDir;
        // pedals: hold the wanted speed (a calm driver is gentle on both), brake hard enough to stop behind a car
        const err = target - sp;
        const gentle = 0.45 + 0.55 * ag;
        let throttle = 0, brake = 0;
        if (err > -0.4) throttle = clamp(0.06 + sp / Math.max(10, s.maxSpeed) * 0.5 + err * 0.32, 0, gentle);
        else brake = clamp((-err - 0.4) * 0.22 * (0.8 + 0.5 * ag), 0, 1);
        const room = nearest - gap;
        if (nearest < 40 && sp > 0.5) {
          const need = (sp * sp) / (2 * Math.max(0.4, room));          // deceleration needed to stop in the room left
          if (need > 1.2) { throttle = 0; brake = Math.max(brake, clamp(need / v.cfg.brake * 1.25, 0, 1)); }
        }
        const holding = target < 0.3 && sp < 0.6;
        if (holding) { throttle = 0; brake = 1; }
        // shoved into a wall or a post and stuck there: back out a little, then carry on
        if (sp < 0.4 && target > 1.5 && room > 2 && !holding) ai.unstickT = (ai.unstickT ?? 0) + dt; else if (sp > 2) ai.unstickT = 0;
        if ((ai.unstickT ?? 0) > 2.5) { v.reverseT = 1.4; ai.unstickT = 0; }
        let hold = true;
        if (v.reverseT > 0) { v.reverseT -= dt; throttle = 0; brake = 0.6; hold = false; steer = -steer; }
        v.drive(dt, throttle, brake, steer, false, this.world, hold);
        // how far along the lane it is now: project the car onto the lane line
        for (let it = 0; it < 2; it++) {
          const q = poseAt(ai.s);
          ai.s = Math.max(0, ai.s + clamp((v.x - q.x) * Math.cos(q.h) + (v.z - q.z) * Math.sin(q.h), -4, 4));
        }
        ai.pushX = 0; ai.pushZ = 0;
        // lost the lane altogether (shunted across the road, chased off it, a turn it could not make): after a few
        // seconds, take up the nearest road in the direction it is facing and carry on from there
        const q = poseAt(ai.s), off = Math.hypot(q.x - v.x, q.z - v.z);
        ai.lostT = off > 7 && !ai.hold && !behind ? (ai.lostT ?? 0) + dt : off > 7 && behind ? (ai.lostT ?? 0) + dt * 0.4 : 0;
        if (ai.lostT > 4) {
          ai.lostT = 0;
          let ne: { e: GEdge; s: number; d: number } | null = null;
          for (const ed of this.world.edgesNear(v.x, v.z, 30)) for (let i = 1; i < ed.pts.length; i++) {
            const a = ed.pts[i - 1], b = ed.pts[i], bx = b[0] - a[0], bz = b[1] - a[1], l2 = bx * bx + bz * bz || 1;
            const tt = clamp(((v.x - a[0]) * bx + (v.z - a[1]) * bz) / l2, 0, 1), d = Math.hypot(a[0] + bx * tt - v.x, a[1] + bz * tt - v.z);
            if (d < 30 && (!ne || d < ne.d)) ne = { e: ed, s: ed.cum[i - 1] + tt * Math.sqrt(l2), d };
          }
          if (ne) {
            const hA = edgePose(ne.e, true, ne.s, 0).h, fwd = Math.abs(angleDiff(v.h, hA)) < Math.PI / 2;
            ai.ref = { edge: ne.e, forward: fwd }; ai.s = fwd ? ne.s : ne.e.len - ne.s;
            ai.lane = this.laneFor(ne.e, v.type); ai.next = undefined; ai.prev = undefined; ai.dodge = 0;
          }
        }
      } else {
        // far away / out of sight: moves along its lane without the full physics (nobody can see it)
        v.kinematic = true;
        v.speed += clamp(target - v.speed, -v.spec.brake * (0.6 + 0.4 * ag) * dt, v.spec.accel * (0.55 + 0.6 * ag) * dt);
        if (v.speed < 0) v.speed = 0;
        ai.s += v.speed * dt;
      }
      while (ai.s > ai.ref.edge.len) {
        ai.s -= ai.ref.edge.len;
        ai.prev = ai.ref; ai.prevLane = ai.lane;
        ai.ref = ai.next ?? this.nextRef(ai.ref);
        ai.lane = ai.next ? ai.nextLane! : this.laneFor(ai.ref.edge, v.type);
        ai.next = undefined;
      }
      if (v.kinematic) {
        const pose = this.lanePose(ai, ai.s, laneNow);
        // knocked off line by a crash: ease back
        ai.pushX *= Math.max(0, 1 - dt * 1.2); ai.pushZ *= Math.max(0, 1 - dt * 1.2);
        const nx = pose.x + ai.pushX, nz = pose.z + ai.pushZ;
        v.x += (nx - v.x) * Math.min(1, dt * 10);
        v.z += (nz - v.z) * Math.min(1, dt * 10);
        v.h += angleDiff(v.h, pose.h) * Math.min(1, dt * 6);
        v.setKinematic(Math.cos(v.h) * v.speed, Math.sin(v.h) * v.speed, dt);
        v.y = ai.ref.edge.bridge ? this.world.heightAt(v.x, v.z, v.y) : 0.08 + (v.y - 0.08) * 0.8;
      }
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
    // cars people parked and walked away from add up while you stay in one area (only cars 400 m off went): beyond
    // a dozen, the farthest one out of sight (over 90 m away) quietly goes, one every few seconds. Never a police
    // car, a kept (scripted) car, one whose crew is out or one somebody is on the way back to.
    if ((this.trimT -= dt) <= 0) {
      this.trimT = 3;
      const parked = this.vehicles.filter((v) => !v.dead && !v.driver && !v.keep && v.type !== 'heli' && v.type !== 'police' && !v.crewOut && !v.seatHeld && !(this.claimed?.(v) ?? false));
      if (parked.length > 12 && this.hiddenAt) {
        let far: Vehicle | null = null, fd = 90;
        for (const v of parked) { const d = Math.hypot(v.x - px, v.z - pz); if (d > fd && this.hiddenAt(v.x, v.z)) { far = v; fd = d; } }
        if (far) this.remove(far);
      }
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

/** where a patrol car pulls up: the point, the road (graph edge) it is on and how far along it */
interface Stop { x: number; z: number; ux: number; uz: number; px: number; pz: number; ok: boolean; e?: GEdge; s?: number; t?: number }

export class Police {
  stars = 0;
  evadeT = 0;
  bustT = 0;
  chasers: Vehicle[] = [];
  private pathTimer = 0;
  /** each chaser's best distance to you lately and how long since it last got closer */
  private progress = new WeakMap<Vehicle, { d: number; t: number }>();
  /** patrol cars that have pulled up at the kerb for a suspect on foot (stopped where they meant to) */
  pulled = new WeakSet<Vehicle>();
  /** distance left by the road for a car pulling up (for its headway) */
  private left = new WeakMap<Vehicle, number>();
  private stops = new WeakMap<Vehicle, Stop>();

  constructor(private world: World, private traffic: Traffic) {}

  /** Seconds until the police turn up (someone has to call them first). Longer early in the game. */
  respondT = 0;
  playTime = 0;
  /** time the police have been out looking (s) */
  huntT = 0;
  /** where the police last knew you to be (the crime, or a patrol car close by): you get away only by leaving it */
  knownX = NaN; knownZ = NaN;
  addStar(n = 1) {
    const was = this.stars;
    this.stars = Math.min(5, this.stars + n);
    this.evadeT = 0;
    this.knownX = NaN;   // the new call gives your place (set on the next update)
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
  /** Road route from A to B: the roads' own shape (bends and all, so nothing cuts across the grass), optionally
   *  in the left-hand lane; starts at the point of it nearest A. */
  /** The road-graph edge passing nearest (x, z) within r: the edge, how far along it, and the distance. */
  nearestEdge(x: number, z: number, r = 20): { e: GEdge; s: number; d: number } | null {
    let best: { e: GEdge; s: number; d: number } | null = null;
    for (const e of this.world.edgesNear(x, z, r)) {
      for (let i = 1; i < e.pts.length; i++) {
        const a = e.pts[i - 1], b = e.pts[i], bx = b[0] - a[0], bz = b[1] - a[1], l2 = bx * bx + bz * bz || 1;
        const t = clamp(((x - a[0]) * bx + (z - a[1]) * bz) / l2, 0, 1);
        const d = Math.hypot(a[0] + bx * t - x, a[1] + bz * t - z);
        if (d < r && (!best || d < best.d)) best = { e, s: e.cum[i - 1] + t * Math.sqrt(l2), d };
      }
    }
    return best;
  }

  /** Every road-graph edge passing within r of (x, z), with how far along and how far off. */
  edgesAt(x: number, z: number, r: number): { e: GEdge; s: number; d: number }[] {
    const out: { e: GEdge; s: number; d: number }[] = [];
    for (const e of this.world.edgesNear(x, z, r)) {
      let best: { e: GEdge; s: number; d: number } | null = null;
      for (let i = 1; i < e.pts.length; i++) {
        const a = e.pts[i - 1], b = e.pts[i], bx = b[0] - a[0], bz = b[1] - a[1], l2 = bx * bx + bz * bz || 1;
        const t = clamp(((x - a[0]) * bx + (z - a[1]) * bz) / l2, 0, 1);
        const d = Math.hypot(a[0] + bx * t - x, a[1] + bz * t - z);
        if (d < r && (!best || d < best.d)) best = { e, s: e.cum[i - 1] + t * Math.sqrt(l2), d };
      }
      if (best) out.push(best);
    }
    return out.sort((p, q) => p.d - q.d).slice(0, 4);
  }

  /** Points along edge e from s0 to s1 (either way), every ~4 m, in the left lane for that direction. */
  private alongEdge(e: GEdge, s0: number, s1: number, lane: boolean) {
    const out: { x: number; z: number }[] = [];
    const fwd = s1 >= s0, off = lane && !e.oneway ? e.w * 0.25 : 0;
    const n = Math.max(1, Math.round(Math.abs(s1 - s0) / 4));
    for (let i = 1; i <= n; i++) {
      const q = sampleAt(e.pts, e.cum, s0 + ((s1 - s0) * i) / n), dx = fwd ? q.dx : -q.dx, dz = fwd ? q.dz : -q.dz;
      out.push({ x: q.x + dz * off, z: q.z - dx * off });
    }
    return out;
  }

  route(ax: number, az: number, bx: number, bz: number, lane = false, goalIds?: number[], h?: number, useNodes = false): { x: number; z: number }[] {
    const nodes = this.world.nodes;
    // a few junctions near each end (the nearest one may sit on a bit of road cut off from the rest, or a one-way
    // street going the wrong way): searched from all the start ones at once, done at the first goal one reached
    const nearest = (x: number, z: number, k: number, needOut: boolean) => {
      const best: { id: number; d: number }[] = [];
      for (const n of nodes) {
        if (needOut && !n.out.length) continue;
        const d = Math.hypot(n.x - x, n.z - z);
        if (best.length < k || d < best[best.length - 1].d) { best.push({ id: n.id, d }); best.sort((p, q) => p.d - q.d); if (best.length > k) best.pop(); }
      }
      return best;
    };
    const goals = nearest(bx, bz, 4, false);
    // start: on the road the car is on, to either end of it (turning round costs a bit, and a one-way only goes
    // one way); off any road, the junctions nearest it
    const prefix = new Map<number, { x: number; z: number }[]>();
    let starts: { id: number; d: number }[] = [];
    // every road within a few metres (by a junction or a dual carriageway there are several), the nearest favoured
    for (const ce of useNodes ? [] : this.edgesAt(ax, az, 9)) {
      const e = ce.e, q = sampleAt(e.pts, e.cum, ce.s);
      const facing = h === undefined ? 0 : Math.cos(h) * q.dx + Math.sin(h) * q.dz;
      const turn = 45, side = ce.d * 4;
      const add = (id: number, d: number, pre: { x: number; z: number }[]) => {
        const old = starts.find((o) => o.id === id);
        if (old && old.d <= d) return;
        if (old) old.d = d; else starts.push({ id, d });
        prefix.set(id, pre);
      };
      add(e.b, e.len - ce.s + (facing < -0.3 ? turn : 0) + side, this.alongEdge(e, ce.s, e.len, lane));
      // back along it: a turn round; against a one-way only as a last resort (a police car with its siren on)
      add(e.a, ce.s + (facing > 0.3 ? turn : 0) + side + (e.oneway ? 180 : 0), this.alongEdge(e, ce.s, 0, lane));
    }
    if (!starts.length) starts = nearest(ax, az, 4, true).map((q) => ({ id: q.id, d: q.d * 1.5 }));
    if (!starts.length || !goals.length) return [];
    const goalSet = goalIds ? new Map(goalIds.map((id) => [id, 0] as [number, number])) : new Map(goals.filter((q) => q.d < goals[0].d + 60).map((q) => [q.id, q.d] as [number, number]));
    const open = new Map<number, number>(), cost = new Map<number, number>();
    for (const st of starts) { const c0 = st.d; if (c0 < (cost.get(st.id) ?? Infinity)) { cost.set(st.id, c0); open.set(st.id, c0 + Math.hypot(nodes[st.id].x - bx, nodes[st.id].z - bz)); } }
    const from = new Map<number, number>();
    const via = new Map<number, GRef>();
    let guard = 0, g = -1;
    while (open.size && guard++ < 8000) {
      let cur = -1, cf = Infinity;
      for (const [id, f] of open) if (f < cf) { cf = f; cur = id; }
      if (goalSet.has(cur)) { g = cur; break; }
      open.delete(cur);
      for (const ref of nodes[cur].out) {
        const nb = ref.forward ? ref.edge.b : ref.edge.a;
        const c = cost.get(cur)! + ref.edge.len;
        if (c < (cost.get(nb) ?? Infinity)) {
          cost.set(nb, c); from.set(nb, cur); via.set(nb, ref);
          open.set(nb, c + Math.hypot(nodes[nb].x - bx, nodes[nb].z - bz) + (goalSet.get(nb) ?? 0) * 0.5);
        }
      }
    }
    if (g < 0) return [];   // no way there by road (never a short cut across the grass)
    const path: { x: number; z: number }[] = [];
    let c: number | undefined = g;
    while (c !== undefined && path.length < 1500) {
      const ref = via.get(c);
      if (!ref) { path.unshift(...(prefix.get(c) ?? [{ x: nodes[c].x, z: nodes[c].z }])); break; }
      const e = ref.edge, pts = ref.forward ? e.pts : [...e.pts].reverse();
      const off = lane && !e.oneway ? e.w * 0.25 : 0;
      const seg: { x: number; z: number }[] = [];
      for (let i = 1; i < pts.length; i++) {
        const q = pts[i], a = pts[i - 1], b = pts[Math.min(pts.length - 1, i + 1)];
        let dx = b[0] - a[0], dz = b[1] - a[1];
        const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
        seg.push({ x: q[0] + dz * off, z: q[1] - dx * off });   // India: keep left
      }
      path.unshift(...seg);
      c = from.get(c);
    }
    // start where the route passes nearest A (not back at a junction behind it)
    let bi = 0, bd = Infinity;
    for (let i = 0; i < Math.min(path.length, 60); i++) { const d = Math.hypot(path[i].x - ax, path[i].z - az); if (d < bd) { bd = d; bi = i; } }
    if (bi > 0) path.splice(0, bi);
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
      // only a patrol car with its crew in it (one driving, or already on a call): never an empty one (a picket's parked
      // car, one you stole and left) -- nobody would be driving it
      if (v.type === 'police' && !v.dead && !this.chasers.includes(v) && (v.driver === 'ai' || v.driver === 'police') && dd < 300) {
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
        // (and, for a suspect on foot, with a kerb near them it can get to)
        if (!path.length || Math.hypot(last.x - px, last.z - pz) > 80 || (playerSpeed >= 99 && !this.curbStop(v, px, pz, this.chasers.length))) this.traffic.remove(v);
        else {
          // out of sight, so it can start off facing the way its route goes (not into a dead end)
          const q = path.find((p) => Math.hypot(p.x - v.x, p.z - v.z) > 6);
          if (q) { v.h = Math.atan2(q.z - v.z, q.x - v.x); v.speed = 4; v.vx = Math.cos(v.h) * 4; v.vz = Math.sin(v.h) * 4; }
          v.setDriver('police'); v.ai = null; v.path = path; this.chasers.push(v); this.progress.set(v, { d: 1e9, t: 0 });
        }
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
      // headway by the road (a car going round the block to reach you first drives away from you)
      const dr = this.left.get(v) ?? d;
      const pr = this.progress.get(v) ?? { d: dr, t: 0 };
      if (v.deployed || this.pulled.has(v) || dr < pr.d - 15) { pr.d = dr; pr.t = 0; } else pr.t += dt;
      this.progress.set(v, pr);
      if (pr.t > 18 && d > 60 && this.traffic.hiddenAt?.(v.x, v.z)) { this.traffic.remove(v); v.dead = true; continue; }
      if (v.deployed) { v.drive(dt, 0, 1, 0, false, world, true); n++; continue; }   // parked, officers out
      // a suspect on foot: each car pulls up at its own distance and a little to one side (they don't stack up
      // in one spot or drive into you); a suspect in a car is followed close
      // a suspect on foot near a road: pull up at the kerb on their side of it (each car its own spot), by the roads
      if (onFoot && d < 320) {
        const st = this.curbStop(v, px, pz, n);
        if (st) { this.pullUp(v, st, dt, replan); n++; continue; }
      }
      this.pulled.delete(v); this.left.delete(v);
      if (onFoot && d < 90) {
        const side = n % 2 ? 1 : -1, ox = -(pz - v.z) / (d || 1), oz = (px - v.x) / (d || 1);
        const k = Math.min(1, d / 40) * (3 + n * 2) * side;
        this.pursue(v, px + ox * k, pz + oz * k, dt, replan, false, 15 + n * 6, true);
      } else this.pursue(v, px, pz, dt, replan, false, 13, onFoot);
      n++;
    }
    // bust when a cop is right next to a (nearly) stopped player
    if (closest < 8 && playerSpeed < 2.2) {
      this.bustT += dt;
      if (this.bustT > 3.5) { this.bustT = 0; return 'busted'; }
    } else this.bustT = Math.max(0, this.bustT - dt);
    // evade when no cop is close (once they have had time to get here)
    if (Number.isNaN(this.knownX) || closest < 70) { this.knownX = px; this.knownZ = pz; }
    const moved = Math.hypot(px - this.knownX, pz - this.knownZ) > 110;
    if (closest > 150 && moved && ((this.respondT <= 0 && this.huntT > 25) || (this.respondT > 0 && this.stars <= 1))) {
      this.evadeT += dt;
      if (this.evadeT > (this.respondT > 0 ? 14 : 8 + this.stars * 2)) { this.evadeT = 0; this.clear(); return 'evaded'; }
    } else this.evadeT = 0;
    void t;
    return null;
  }

  /** Where patrol car number n pulls up for a suspect on foot at (px, pz): on the road nearest them, at the kerb on
   *  their side, never right on top of them; the next cars a few lengths further along, either way. Kept while the
   *  suspect stays about where they were (so a car doesn't keep changing its mind). Null with no road near. */
  private curbStop(v: Vehicle, px: number, pz: number, n: number) {
    const old = this.stops.get(v);
    // kept while you stay about where you were; a failed search is tried again now and then (the car moves on)
    if (old && Math.hypot(old.px - px, old.pz - pz) < 6 && (old.ok || this.playTime - (old.t ?? 0) < 2)) return old.ok ? old : null;
    const W = this.world;
    // the roads (of the network the cars drive on) nearest you, nearest first
    const cands: { e: GEdge; s: number; d: number }[] = [];
    for (const e of W.edgesNear(px, pz, 130)) {
      let best = Infinity, bs = 0;
      for (let i = 1; i < e.pts.length; i++) {
        const a = e.pts[i - 1], b = e.pts[i], bx = b[0] - a[0], bz = b[1] - a[1], l2 = bx * bx + bz * bz || 1;
        const t = clamp(((px - a[0]) * bx + (pz - a[1]) * bz) / l2, 0, 1);
        const d = Math.hypot(a[0] + bx * t - px, a[1] + bz * t - pz);
        if (d < best) { best = d; bs = e.cum[i - 1] + t * Math.sqrt(l2); }
      }
      if (best < 130) cands.push({ e, s: bs, d: best });
    }
    cands.sort((p, q) => p.d - q.d);
    let k = 0, tried = 0;
    const why: string[] = [];
    for (const c of cands) {
      if (tried >= 10) break;
      const e = c.e, hw = e.w / 2;
      // spots along the kerb on your side, nearest first, the side the car comes from first; the n-th car the n-th one
      const mid = sampleAt(e.pts, e.cum, c.s);
      const from = (v.x - mid.x) * mid.dx + (v.z - mid.z) * mid.dz >= 0 ? 1 : -1;
      const spots: { x: number; z: number; ux: number; uz: number; s: number }[] = [];
      for (const a of [9, 15, 21, 27, 34]) for (const sg of [from, -from]) {
        const s2 = c.s + sg * a;
        if (s2 < 4 || s2 > e.len - 4) continue;
        const q = sampleAt(e.pts, e.cum, s2);
        let nx = -q.dz, nz = q.dx;
        if ((px - q.x) * nx + (pz - q.z) * nz < 0) { nx = -nx; nz = -nz; }
        for (const o of [Math.max(0, hw - 1.6), 0]) {
          const x = q.x + nx * o, z = q.z + nz * o;
          if (Math.hypot(x - px, z - pz) < 7 || !W.onRoad(x, z, -0.8) || W.solidAt(x, z, 1.2)) continue;
          // not up on a flyover deck above you (its ramps down at street level are fine)
          if (e.bridge && W.heightAt(x, z, 99) - W.groundAt(x, z) > 2.5) continue;
          spots.push({ x, z, ux: q.dx, uz: q.dz, s: s2 }); break;
        }
      }
      if (!spots.length) { why.push(e.id + ':nospot'); continue; }
      tried++;
      // reachable by road from where the car is (some bits of road are cut off from the rest)
      const sp0 = spots[0];
      if (!this.roadTo(v, e, sp0.s, sp0.x, sp0.z).length) { why.push(e.id + ':noroute'); continue; }
      why.push(e.id + ':ok' + spots.length + '/k' + k + '/n' + n);
      for (const sp of spots) {
        if (k++ < n) continue;   // that one is for a car ahead of this one
        const st: Stop = { ...sp, px, pz, ok: true, e };
        this.stops.set(v, st);
        return st;
      }
    }
    this.stops.set(v, { x: 0, z: 0, ux: 1, uz: 0, px, pz, ok: false, t: this.playTime });
    (v as unknown as { why?: string }).why = why.join(' ');
    return null;
  }

  /** Drive by the roads to a stop point and stop on it: slows for the corners, eases in and holds the brake. */
  /** The road route to a point on edge e (s along it): by the roads to one of its ends, then along it (left lane)
   *  to the point. Starts where it passes nearest the car. Empty when it can't be reached. */
  private roadTo(v: Vehicle, e: GEdge, s: number, x: number, z: number): { x: number; z: number }[] {
    // already on that road with the stop ahead: straight along it
    const ce = this.nearestEdge(v.x, v.z, 8);
    if (ce && ce.e === e) {
      const q = sampleAt(e.pts, e.cum, ce.s), fwd = Math.cos(v.h) * q.dx + Math.sin(v.h) * q.dz;
      if ((s > ce.s && fwd > 0.2) || (s < ce.s && fwd < -0.2 && !e.oneway)) return [...this.alongEdge(e, ce.s, s, true), { x, z }];
    }
    const ends = e.oneway ? [e.a] : [e.a, e.b];
    const nodes = this.world.nodes;
    const p = this.route(v.x, v.z, x, z, true, ends, v.h);
    if (!p.length) return [];
    const last = p[p.length - 1];
    const fromA = Math.hypot(last.x - nodes[e.a].x, last.z - nodes[e.a].z) <= Math.hypot(last.x - nodes[e.b].x, last.z - nodes[e.b].z) || e.oneway;
    const off = e.oneway ? 0 : e.w * 0.25;
    // along the stop's road from that end, a point every ~4 m, keeping left
    const n = Math.max(1, Math.floor((fromA ? s : e.len - s) / 4));
    for (let i = 1; i < n; i++) {
      const ss = fromA ? (s * i) / n : e.len - ((e.len - s) * i) / n;
      const q = sampleAt(e.pts, e.cum, ss), dx = fromA ? q.dx : -q.dx, dz = fromA ? q.dz : -q.dz;
      p.push({ x: q.x + dz * off, z: q.z - dx * off });
    }
    p.push({ x, z });
    // start where it passes nearest the car (the car may already be on the stop's road)
    let bi = 0, bd = Infinity;
    for (let i = 0; i < p.length; i++) { const d = Math.hypot(p[i].x - v.x, p[i].z - v.z); if (d < bd - 0.01 && (i < 60 || d < 8)) { bd = d; bi = i; } }
    if (bi > 0) p.splice(0, bi);
    return p;
  }

  private pullUp(v: Vehicle, st: Stop, dt: number, replan: boolean) {
    if (replan || !v.path.length || v.path[v.path.length - 1].x !== st.x || v.path[v.path.length - 1].z !== st.z) {
      const p = st.e && st.s !== undefined ? this.roadTo(v, st.e, st.s, st.x, st.z) : [];
      v.path = p.length ? p : [{ x: st.x, z: st.z }];
    }
    const fp = this.followPath(v, v.path);
    const rest = fp.rest;
    this.left.set(v, rest);
    const diff = angleDiff(v.h, Math.atan2(fp.tz - v.z, fp.tx - v.x));
    let steer = clamp(diff * 2.2, -1, 1);
    const sp = v.speed;
    // the speed it may have here: able to stop at the point (a firm but normal stop), slow enough for the bends
    // ahead, and a crawl for the last metres
    const decel = v.spec.brake * 0.45;
    let vmax = Math.min(fp.vmax, Math.sqrt(2 * decel * Math.max(0, rest - 0.8)));
    if (Math.abs(diff) > 0.6) vmax = Math.min(vmax, 4 + 14 * Math.max(0, 1.6 - Math.abs(diff)));
    if (rest < 6) vmax = Math.min(vmax, 1 + rest * 0.6);
    let throttle = 0, brake = 0;
    // there (or close by but off its line: pull up here rather than circle round the spot)
    if (rest < 0.9 || (rest < 12 && Math.abs(diff) > 0.7 && v.path.length <= 2)) { brake = 1; steer = 0; }
    else if (sp < vmax - 0.5) throttle = clamp((vmax - sp) / 6, 0.15, 1);
    else if (sp > vmax + 0.5) brake = clamp((sp - vmax) / 6, 0.1, 1);
    if (brake === 1 && Math.abs(sp) < 0.4) this.pulled.add(v); else if (rest > 4) this.pulled.delete(v);
    // unstick: reverse for a moment
    if (Math.abs(sp) < 1 && rest > 4 && brake < 1) v.stuckT += dt; else v.stuckT = 0;
    if (v.stuckT > 1.6) { v.reverseT = 1.1; v.stuckT = 0; }
    const backing = v.reverseT > 0;
    if (backing) { v.reverseT -= dt; throttle = 0; brake = 1; steer = -steer; }
    // braking only brakes (never backs it up), unless it is reversing out of a jam
    v.drive(dt, throttle, brake, steer, false, this.world, !backing);
  }

  /** Following a road path (path[0] = the next point; passed points are dropped): a point a little way ahead on it
   *  to steer for (further ahead the faster it goes), the distance left, and the speed the bends ahead allow
   *  (each bend's radius from three points along it; braking for it in time). */
  followPath(v: Vehicle, path: { x: number; z: number }[]) {
    while (path.length > 1) {
      const a = path[0], b = path[1], dx = a.x - v.x, dz = a.z - v.z;
      if (Math.hypot(dx, dz) < 2.5 || dx * (b.x - a.x) + dz * (b.z - a.z) < 0) path.shift(); else break;
    }
    const pts = [{ x: v.x, z: v.z }, ...path.slice(0, 80)];
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].z - pts[i - 1].z));
    let rest = cum[cum.length - 1];
    for (let i = 81; i < path.length; i++) rest += Math.hypot(path[i].x - path[i - 1].x, path[i].z - path[i - 1].z);
    const along = cum[cum.length - 1];
    let k = 1;
    const at = (d: number) => {
      d = Math.min(Math.max(0, d), along);
      while (k > 1 && cum[k - 1] > d) k--;
      while (k < cum.length - 1 && cum[k] < d) k++;
      const a = pts[k - 1], b = pts[k] ?? a, l = cum[k] - cum[k - 1] || 1, f = (d - cum[k - 1]) / l;
      return { x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f };
    };
    const L = clamp(3 + Math.abs(v.speed) * 0.35, 3.5, 11);
    const t = at(Math.min(L, along));
    let vmax = 24;   // ~86 km/h: fast through town, not reckless
    const decel = v.spec.brake * 0.45;
    for (let d = 0; d + 14 <= Math.min(along, 100); d += 3) {
      k = 1;
      const a = at(d), b = at(d + 7), c = at(d + 14);
      const ab = Math.hypot(b.x - a.x, b.z - a.z), bc = Math.hypot(c.x - b.x, c.z - b.z), ca = Math.hypot(a.x - c.x, a.z - c.z);
      const cross = Math.abs((b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x));
      const R = cross < 1e-3 ? 1e4 : (ab * bc * ca) / (2 * cross);
      const vc = clamp(Math.sqrt(0.5 * 9.8 * R), 4.5, 40);
      vmax = Math.min(vmax, Math.sqrt(vc * vc + 2 * decel * d));
    }
    return { tx: t.x, tz: t.z, rest, vmax };
  }

  /** Drive a free vehicle after a target: straight at it when close / in view, else along the road route. */
  pursue(v: Vehicle, px: number, pz: number, dt: number, replan: boolean, ram = false, stopAt = 13, onFootTarget = false) {
    const world = this.world;
    {
      const d = Math.hypot(px - v.x, pz - v.z);
      let tx = px, tz = pz, bendV = 99;
      // straight at the target only when close (a suspect on foot: only for the last few metres, else by road)
      const clear = onFootTarget ? d < 22 : d < 45 || this.lineClear(v.x, v.z, px, pz);
      if (!clear) {
        if (replan || !v.path.length) v.path = this.route(v.x, v.z, px, pz, onFootTarget, undefined, v.h);
        if (v.path.length) { const fp = this.followPath(v, v.path); tx = fp.tx; tz = fp.tz; bendV = fp.vmax; }
        else if (onFootTarget) {   // no road there: wait at the roadside (the crew go on foot if near enough)
          v.drive(dt, 0, 1, 0, false, world, true);
          if (d < 140 && Math.abs(v.speed) < 0.4) this.pulled.add(v);
          return;
        }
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
        const turnSp = Math.min(bendV, 8 + 36 * Math.max(0, 1 - Math.abs(diff) / 1.1));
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
