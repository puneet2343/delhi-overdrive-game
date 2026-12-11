/**
 * Getting in and out of cars: one system for the player, people and police.
 *
 * Getting in: walk to the chosen door (round the end of the car if you are on the far side), stop clear of its swing,
 * the door opens on its hinge, step into the opening and turn your back to the seat, bend and sit down on the seat edge
 * (head ducked under the roof), swing the legs in while turning to face forward, settle, and the door is pulled shut.
 * From the front passenger's door the player then slides across the cabin into the driver's seat (hips lifted over
 * the console, knees drawn up), never by teleport. Getting out is the same in reverse: (slide across if the driver's
 * door is blocked,) the door opens, legs swing out first, stand up in the opening, step clear, the door shuts.
 *
 * The seated person is the real model posed by models.sitBlend (standing <-> sat on the seat edge <-> seated), child of
 * the car's group, so it moves with the car. The walking person is hidden only while that seated figure stands in for
 * them, at the same spot, facing the same way: nobody pops out of or into thin air.
 *
 * Car frame: x forward, z to the right, y up from the road.
 */
import * as THREE from 'three';
import { Vehicle } from './vehicles';
import { seatedHuman, sitBlend, makeHat, headBone, dressHuman, type Dress } from './models';

const ease = (t: number) => { t = Math.max(0, Math.min(1, t)); return t * t * (3 - 2 * t); };
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
/** hip height of someone standing (the pivot when they bend) */
const STAND_HIP = 0.95;

/** One way into the car: a door (or the opening where one would be), and the seat behind it. */
export interface Way {
  key: string | null;   // door key; null: no door to open (a body without door parts, or the door was torn off)
  side: number;         // +1 right, -1 left
  front: boolean;
  driver: boolean;      // the driver's seat is behind it
  seat: { x: number; y: number; z: number };   // hips, car frame
  id: string;           // seat name: 'D' driver, 'P' front passenger, 'R<key>' a rear seat
}

/** Cars you sit down into through a door (not bikes, autos, buses, lorries or the helicopter). */
export function cabin(v: Vehicle): boolean {
  return (v.type === 'car' || v.type === 'sport' || v.type === 'police') && v.realModel && !v.wrecked && !v.flipped;
}

/** The two front ways in: the driver's side first. A body with doors but no front door on a side has no way in there. */
export function frontWays(v: Vehicle): Way[] {
  const sp = v.driverSeat(), ds = Math.sign(sp.z) || 1, hasDoors = v.doors.length > 0;
  const out: Way[] = [];
  for (const driver of [true, false]) {
    const side = driver ? ds : -ds;
    let key: string | null = null;
    if (hasDoors) {
      const d = v.frontDoorOn(side);
      if (!d) continue;
      key = d.gone ? null : d.key;
    }
    out.push({ key, side, front: true, driver, seat: { x: sp.x, y: sp.y, z: side * Math.abs(sp.z || 0.36) }, id: driver ? 'D' : 'P' });
  }
  return out;
}

/** Every way in: the two front ones and the rear doors (rear seats). */
export function allWays(v: Vehicle): Way[] {
  const ws = frontWays(v);
  const taken = new Set(ws.map((w) => w.key));
  for (const d of v.doors) {
    if (d.gone || taken.has(d.key)) continue;
    const info = v.doorInfo(d.key);
    if (!info || info.front) continue;
    const st = v.seatFor(d.key);
    ws.push({ key: d.key, side: info.side, front: false, driver: false, seat: { x: st.x, y: st.y, z: st.z }, id: 'R' + d.key });
  }
  return ws;
}

/**
 * Spots by a way, car frame: 'in' standing in the opening beside the seat, 'edge' sat on the seat's outer edge,
 * 'wait' just clear of the opening door's swing, 'clear' a step out, past the door's swing (so it can be shut).
 */
export function waySpot(v: Vehicle, w: Way, where: 'in' | 'edge' | 'wait' | 'clear'): { x: number; z: number } {
  const W = v.halfW, s = w.side;
  if (where === 'in') return { x: w.seat.x, z: s * (W + 0.3) };
  if (where === 'edge') return { x: w.seat.x, z: s * Math.max(Math.abs(w.seat.z) + 0.2, W - 0.34) };
  if (where === 'clear') return { x: w.seat.x - 0.15, z: s * (W + 1.25) };
  const info = w.key ? v.doorInfo(w.key) : null;
  if (!info || info.kind === 'scissor') return { x: w.seat.x - 0.45, z: s * (W + 0.55) };
  // a door hinged at its front edge swings forward and out: wait behind its back edge (a coach door: in front of it)
  return info.kind === 'coach' ? { x: info.x + info.len + 0.35, z: s * (W + 0.5) } : { x: info.x - info.len - 0.35, z: s * (W + 0.5) };
}
/** World (x, z) of a way's spot. */
export function wayWorld(v: Vehicle, w: Way, where: 'in' | 'edge' | 'wait' | 'clear') { const s = waySpot(v, w, where); return v.toWorld(s.x, s.z); }
/** Where the person of a ride stands when it ends (or is cut short, e.g. the car is hit): in the opening, or where
 *  their hips are if they were already standing up out of the seat. */
export function rideExit(r: Ride): { x: number; z: number } {
  const st = r.stages[r.i];
  return st === 'sit' ? r.v.toWorld(r.x, r.z) : wayWorld(r.v, r.way, 'in');
}
/** World heading of someone standing in the opening with their back to the seat (facing out). */
export function outward(v: Vehicle, w: Way) { return v.h + w.side * Math.PI / 2; }

/** Can someone use this way now: the door swings open without hitting anything, and there is room to stand in it. */
export function wayClear(v: Vehicle, w: Way): boolean {
  if (w.key) return v.doorClear(w.key);
  const B = Vehicle.doorBlocked;
  if (!B) return true;
  for (const wh of ['in', 'clear'] as const) {
    const q = wayWorld(v, w, wh);
    if (B(q.x, v.y + (wh === 'in' ? 0.9 : 0.5), q.z, v)) return false;
  }
  return true;
}

/**
 * Where to walk next on the way to a door: straight to the spot by it, or first round the nearer end of the car when
 * you are on the far side (never through the car).
 */
export function approachPoint(v: Vehicle, w: Way, px: number, pz: number): { x: number; z: number; last: boolean } {
  const c = Math.cos(v.h), s = Math.sin(v.h), dx = px - v.x, dz = pz - v.z;
  const lx = dx * c + dz * s, lz = -dx * s + dz * c;
  const W = v.halfW, L = v.halfL;
  const wait = waySpot(v, w, 'wait');
  // on the door's side (clear of the body), or past an end of the car and able to walk along the side: go to it
  const onSide = Math.sign(lz) === w.side && Math.abs(lz) > W + 0.25;
  if (onSide) { const q = v.toWorld(wait.x, wait.z); return { ...q, last: true }; }
  // round the nearer end: to the corner on the door's side
  const ex = (lx >= 0 ? 1 : -1) * (L + 0.75);
  const inEnd = Math.abs(lx) > L + 0.4;   // already beyond that end: the corner is on the way
  const corner = v.toWorld(ex, w.side * (W + 0.6));
  if (inEnd && Math.abs(lz - w.side * (W + 0.6)) < 0.4) { const q = v.toWorld(wait.x, wait.z); return { ...q, last: true }; }
  // not yet beyond the end: first out to the end on our own side, then across
  if (!inEnd) { const q = v.toWorld(ex, Math.sign(lz || 1) * (W + 0.6)); return { ...q, last: false }; }
  return { ...corner, last: false };
}

/** Dress a seated figure exactly like the walking person it stands in for (same model: same parts in the same order,
 *  so their materials carry the clothes, uniform and skin), cap / helmet included. */
export function lookLike(holder: THREE.Object3D, src: THREE.Object3D | null | undefined, dress?: Dress | null) {
  let copied = false;
  if (src) {
    const a: THREE.Mesh[] = [], b: THREE.Mesh[] = [];
    holder.children[0]?.traverse((o) => { if ((o as THREE.Mesh).isMesh) a.push(o as THREE.Mesh); });
    src.traverse((o) => { if ((o as THREE.Mesh).isMesh) b.push(o as THREE.Mesh); });
    if (a.length && a.length === b.length) { a.forEach((m, i) => { m.material = b[i].material; }); copied = true; }
  }
  if (dress && !copied) dressHuman(holder, dress);
  if (dress) addCap(holder, dress);
}
/** Cap / helmet on the head bone (so it stays on while they bend and sit). */
export function addCap(holder: THREE.Object3D, dress: Dress) {
  if (holder.userData.cap) return;
  const hd = headBone(holder);
  if (!hd) return;
  holder.updateMatrixWorld(true);
  const hat = makeHat(dress);
  const p = holder.worldToLocal(hd.getWorldPosition(new THREE.Vector3()));
  hat.position.set(p.x + 0.02, p.y + 0.17, p.z);
  holder.add(hat); holder.updateMatrixWorld(true);
  hd.attach(hat);
  holder.userData.cap = hat;
}

/** A seated figure for a way's seat: the player's model, or a given person's model (look). */
export function makeSitter(w: Way, player: boolean, look?: string | null): THREE.Object3D | null {
  return seatedHuman('car', w.seat.y, player, look ?? undefined);
}

type Stage = 'door' | 'sit' | 'swing' | 'settle' | 'shuffle';
const DUR: Record<Stage, number> = { door: 1.0, sit: 0.62, swing: 0.64, settle: 0.3, shuffle: 1.3 };

export interface Ride {
  v: Vehicle; way: Way; dir: 'in' | 'out'; holder: THREE.Object3D;
  stages: Stage[]; i: number; t: number; pace: number;
  /** in: after sitting, across into the driver's seat; out: first across from the driver's seat */
  shuffle: boolean;
  /** called once: ok false if the car was wrecked / driven off on the way */
  done: (ok: boolean, r: Ride) => void;
  /** hips now (car frame) and facing (yaw in the car frame; world heading = v.h - yaw) */
  x: number; z: number; yaw: number; over: boolean;
}

/** Runs everyone's getting in / out, and keeps the people who sit in cars that aren't the driver (passengers). */
export class Cabin {
  rides: Ride[] = [];
  /** seated passengers by car and seat id (the driver is the car's own seat figure) */
  private riders = new Map<Vehicle, Map<string, THREE.Object3D>>();

  /** Start climbing in (holder stands in the way's opening) or out (holder sits in its seat). */
  start(v: Vehicle, way: Way, dir: 'in' | 'out', holder: THREE.Object3D, opts: { shuffle?: boolean; pace?: number; done: (ok: boolean, r: Ride) => void }): Ride {
    const shuffle = !!opts.shuffle;
    const stages: Stage[] = dir === 'in' ? ['sit', 'swing', 'settle', ...(shuffle ? ['shuffle' as Stage] : [])] : [...(shuffle ? ['shuffle' as Stage] : []), 'door', 'swing', 'sit'];
    const r: Ride = { v, way, dir, holder, stages, i: 0, t: 0, pace: opts.pace ?? 1, shuffle, done: opts.done, x: 0, z: 0, yaw: 0, over: false };
    if (holder.parent !== v.group) v.group.add(holder);
    holder.visible = true;
    this.rides.push(r);
    this.enter(r);
    this.apply(r);
    return r;
  }
  /** Someone is getting in / out of this seat right now. */
  busy(v: Vehicle, id: string) { return this.rides.some((r) => r.v === v && (r.way.id === id || (r.shuffle && id === 'D'))); }
  /** A passenger sits in this seat. */
  hasRider(v: Vehicle, id: string) { return !!this.riders.get(v)?.has(id); }
  riderLook(v: Vehicle, id: string): string | undefined { return this.riders.get(v)?.get(id)?.userData.look; }
  /** Leave a seated figure in a passenger seat. */
  seatRider(v: Vehicle, id: string, h: THREE.Object3D) {
    let m = this.riders.get(v);
    if (!m) this.riders.set(v, (m = new Map()));
    const old = m.get(id);
    if (old && old !== h) v.group.remove(old);
    m.set(id, h);
  }
  /** Take the seated passenger out of a seat (to climb out). */
  takeRider(v: Vehicle, id: string): THREE.Object3D | null {
    const m = this.riders.get(v), h = m?.get(id) ?? null;
    if (h) m!.delete(id);
    return h;
  }
  /** A seat that is free: nobody sits there and nobody is getting in or out of it. */
  free(v: Vehicle, w: Way) {
    if (this.busy(v, w.id)) return false;
    if (w.driver) return !(v.driver === 'ai' || v.driver === 'police' || v.driver === 'player') || v.crewOut;
    return !this.hasRider(v, w.id);
  }

  private enter(r: Ride) {
    const st = r.stages[r.i], w = r.way;
    // the door: opened before stepping in (by whoever walked up); pulled shut once seated; opened from inside to get out
    if (st === 'settle' && w.key) r.v.setDoor(w.key, false);
    if (st === 'door' && w.key) r.v.setDoor(w.key, true);
  }

  update(dt: number, cam: { x: number; z: number }, alive: Vehicle[]) {
    for (const r of [...this.rides]) this.step(r, dt);
    // passengers: gone with their car; drawn only near the camera
    for (const [v, m] of this.riders) {
      if (v.dead || !alive.includes(v)) { this.riders.delete(v); continue; }
      const show = !v.wrecked && !v.flipped && Math.hypot(v.x - cam.x, v.z - cam.z) < 55;
      for (const h of m.values()) h.visible = show;
    }
  }

  private step(r: Ride, dt: number) {
    const v = r.v;
    if (v.dead || v.wrecked || Math.hypot(v.vx, v.vz) > 3.5) { this.finish(r, false); return; }
    r.t += dt * r.pace;
    const st = r.stages[r.i];
    let end = r.t >= DUR[st];
    // getting out: the door has to be open first (a keyless opening: straight on)
    if (st === 'door') end = !r.way.key || v.doorAngle(r.way.key) > 0.72 || r.t >= DUR.door * 1.4;
    if (end) {
      r.i++; r.t = 0;
      if (r.i >= r.stages.length) { r.i = r.stages.length - 1; r.t = DUR[r.stages[r.i]]; this.apply(r); this.finish(r, true); return; }
      this.enter(r);
    }
    this.apply(r);
  }

  private finish(r: Ride, ok: boolean) {
    if (r.over) return;
    r.over = true;
    this.rides = this.rides.filter((q) => q !== r);
    r.done(ok, r);
  }

  /** Pose the figure for the ride's stage and time. */
  private apply(r: Ride) {
    const v = r.v, w = r.way, st = r.stages[r.i], q = Math.min(1, r.t / DUR[st]);
    const IN = waySpot(v, w, 'in'), EDGE = waySpot(v, w, 'edge');
    const drv = v.driverSeat();
    const yawOut = -w.side * Math.PI / 2;
    const inn = r.dir === 'in';
    // the seat the figure is in before the doorway part: the way's own seat, or (getting out across) still the driver's
    const seat = w.seat;
    switch (st) {
      case 'sit': {   // standing in the opening, back to the seat <-> sat on the seat edge; bent forward, head ducked
        const u = ease(inn ? q : 1 - q);
        this.pose(r, lerp(IN.x, EDGE.x, u), lerp(IN.z, EDGE.z, u), yawOut, u, 0.5 * Math.sin(Math.min(1, u * 1.15) * Math.PI) + 0.08 * u, 0, 0);
        break;
      }
      case 'swing': {   // on the edge facing out <-> seated facing forward: legs come in over the sill (or go out first)
        const u = ease(inn ? q : 1 - q);
        this.pose(r, lerp(EDGE.x, seat.x, u), lerp(EDGE.z, seat.z, u), lerp(yawOut, 0, u), 1 + u, 0.08 + 0.12 * Math.sin(u * Math.PI) - 0.08 * u, 0, 0.03 * Math.sin(u * Math.PI));
        break;
      }
      case 'settle':
        this.pose(r, seat.x, seat.z, 0, 2, 0, 0, 0);
        break;
      case 'door': {   // reaching for the handle and pushing the door open: a lean towards it
        const u = Math.sin(Math.min(1, q * 1.6) * Math.PI);
        this.pose(r, seat.x, seat.z, 0, 2, 0.05 * u, w.side * 0.08 * u, 0);
        break;
      }
      case 'shuffle': {   // across the front: hips up over the console, knees drawn up, leaning the way they go
        const u = ease(q), b = Math.sin(u * Math.PI);
        const from = inn ? seat : drv, to = inn ? drv : seat;
        const sg = Math.sign(to.z - from.z) || 1;
        this.pose(r, lerp(from.x, to.x, u), lerp(from.z, to.z, u), -sg * 0.14 * b, 2 - 0.45 * b, 0.1 * b, sg * 0.15 * b, 0.08 * b);
        break;
      }
    }
  }

  /** Place the figure: hips over (x, z) in the car frame, facing yaw, sit amount k (0..2), bent forward (lean), tilted
   *  sideways (roll, + to the person's right), lifted. Lean and roll pivot at the hips, not the feet. */
  private pose(r: Ride, x: number, z: number, yaw: number, k: number, lean: number, roll: number, lift: number) {
    const h = r.holder;
    sitBlend(h, k);
    const hy = k >= 1 ? r.way.seat.y : lerp(STAND_HIP, r.way.seat.y, k);
    const ox = -hy * Math.sin(lean), oy = hy * (1 - Math.cos(lean)) + hy * (1 - Math.cos(roll)) + lift, oz = -hy * Math.sin(roll);
    const c = Math.cos(yaw), s = Math.sin(yaw);
    h.position.set(x + ox * c + oz * s, oy, z - ox * s + oz * c);
    h.rotation.set(roll, yaw, -lean, 'YXZ');
    r.x = x; r.z = z; r.yaw = yaw;
  }
}
