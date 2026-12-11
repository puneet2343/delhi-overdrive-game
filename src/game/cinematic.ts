/* Cinematic cameras for the menu background, the character introduction and the pre-rendered loading clips.
   Every shot is the real, live city: the same world, traffic, people and lighting as the game. A shot is a camera
   path over normalised time 0..1 plus a focus distance for the depth of field. Cuts go through a short fade. */

import * as THREE from 'three';
import type { World } from './world';
import type { Vehicle } from './vehicles';

export interface CineCtx {
  world: World;
  vehicles: () => Vehicle[];
  player: { x: number; y: number; z: number; h: number };
  focus: { x: number; z: number };
  flag: { x: number; z: number };
}

export interface Shot {
  name: string;
  dur: number;
  fov: number;
  /** set the camera for time k (0..1 through the shot); returns the focus distance (metres) */
  at(k: number, cam: THREE.PerspectiveCamera, dt: number): number;
  /** depth-of-field strength 0..1 */
  dof: number;
}

const ease = (k: number) => k * k * (3 - 2 * k);
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

/* ---------------------------------------------------------------- framing checks
   A shot is only used when nothing solid (a building, a wall, a fence, a pillar) stands between the camera and what it
   looks at, and the camera itself is in the open. Each shot tries a few variations (angle, side, place) and takes the
   first clear one. */

const LOOK = new THREE.Vector3();
function look(cam: THREE.PerspectiveCamera, x: number, y: number, z: number) { LOOK.set(x, y, z); cam.lookAt(LOOK); }
const probe = new THREE.PerspectiveCamera();

/** strict: any solid counts, however low (a low wall carries railings that are not solids themselves) */
function clearLine(w: World, a: THREE.Vector3, b: THREE.Vector3, skipEnd: number, strict = false) {
  if (w.solidAt(a.x, a.z, 0.6) && w.solidAtTop(a.x, a.z, 0.6, a.y)) return false;
  const d = Math.hypot(b.x - a.x, b.z - a.z), n = Math.max(6, Math.ceil(d / 1.2));
  for (let i = 1; i < n; i++) {
    const t = i / n;
    if (d * (1 - t) < skipEnd) break;
    const x = lerp(a.x, b.x, t), z = lerp(a.z, b.z, t);
    if (strict ? w.solidAt(x, z, 0.25) : w.solidAtTop(x, z, 0.25, lerp(a.y, b.y, t))) return false;
  }
  return true;
}
/** does the shot stay clear over the parts of its path listed in ks? */
function clearShot(w: World, s: Shot, ks: number[], skipEnd: number, strict = false) {
  for (const k of ks) {
    s.at(k, probe, 1 / 30);
    if (!clearLine(w, probe.position, LOOK, skipEnd, strict)) return false;
  }
  return true;
}
function firstClear(w: World, make: (i: number) => Shot | null, tries: number, ks: number[], skipEnd: number, strict = false): Shot | null {
  for (let i = 0; i < tries; i++) { const s = make(i); if (s && clearShot(w, s, ks, skipEnd, strict)) return s; }
  return null;
}
const KS = [0, 0.25, 0.5, 0.75, 1];

/* ---------------------------------------------------------------- menu shots */

function parliamentArc(c: CineCtx): Shot {
  const a0 = Math.random() * Math.PI * 2;
  return {
    name: 'parliament', dur: 11, fov: 42, dof: 0.25,
    at(k, cam) {
      const a = a0 + k * 0.42, R = 215 - k * 25, C = c.focus;
      cam.position.set(C.x + Math.cos(a) * R, 52 + 16 * ease(k), C.z + Math.sin(a) * R);
      look(cam, C.x, 10, C.z);
      return R;
    },
  };
}

/** a car commercial: low three-quarter view gliding round a car moving through traffic */
function carTrack(c: CineCtx): Shot | null {
  const p = c.player;
  const cars = c.vehicles().filter((v) => !v.dead && v.type !== 'heli' && v.type !== 'bike' && v.ai && v.speed > 4 && Math.hypot(v.x - p.x, v.z - p.z) < 420);
  if (!cars.length) return null;
  const pick = Math.floor(Math.random() * cars.length);
  // the car keeps moving, so only the opening of the shot can be checked
  return firstClear(c.world, (i) => carShot(cars[(pick + (i >> 1)) % cars.length], i & 1 ? 1 : -1), Math.min(10, cars.length * 2), [0, 0.15], 1.6);
}
function carShot(v: Vehicle, side: number): Shot {
  const sm = { x: v.x, y: v.y, z: v.z, h: v.h };
  return {
    name: 'car', dur: 8, fov: 34, dof: 0.55,
    at(k, cam, dt) {
      if (!v.dead) {   // follow the car smoothly (its own motion already is)
        const f = Math.min(1, dt * 4);
        sm.x += (v.x - sm.x) * f; sm.y += (v.y - sm.y) * f; sm.z += (v.z - sm.z) * f;
        let dh = v.h - sm.h; dh = Math.atan2(Math.sin(dh), Math.cos(dh)); sm.h += dh * Math.min(1, dt * 2);
      }
      const ang = sm.h + side * lerp(0.55, 1.25, ease(k)), d = lerp(7.5, 9.5, k);
      cam.position.set(sm.x + Math.cos(ang) * d, sm.y + 1.05, sm.z + Math.sin(ang) * d);
      look(cam, sm.x + Math.cos(sm.h) * 0.8, sm.y + 0.85, sm.z + Math.sin(sm.h) * 0.8);
      return d;
    },
  };
}

/** a crane shot rising up the 63 m tricolour in Central Park, Connaught Place */
function flagCrane(c: CineCtx): Shot {
  const a0 = Math.random() * Math.PI * 2;
  return firstClear(c.world, (i) => flagShot(c, a0 + i * 0.7854), 8, KS, 4) ?? flagShot(c, a0);
}
function flagShot(c: CineCtx, a: number): Shot {
  return {
    name: 'flag', dur: 10, fov: 40, dof: 0.2,
    at(k, cam) {
      const F = c.flag, R = 92 - 18 * k;
      cam.position.set(F.x + Math.cos(a + k * 0.25) * R, lerp(6, 44, ease(k)), F.z + Math.sin(a + k * 0.25) * R);
      look(cam, F.x, lerp(30, 52, ease(k)), F.z);
      return R;
    },
  };
}

/** low beside the Shivaji flyover, looking along the deck as traffic passes over */
function flyover(c: CineCtx): Shot | null {
  const bs = c.world.bridges.filter((b) => b.len > 120 && b.H > 4).sort((x, y) => y.len - x.len);
  if (!bs.length) return null;
  const r0 = Math.random();
  return firstClear(c.world, (i) => {
    const b = bs[Math.floor(i / 6) % bs.length];
    return flyShot(c, b, b.len * (0.18 + ((r0 + i * 0.37) % 1) * 0.5), i & 1 ? 1 : -1, 12 + (i % 3) * 6);
  }, 18, KS, 6);
}
type Br = World['bridges'][number];
function flyShot(c: CineCtx, b: Br, s0: number, side: number, gap: number): Shot | null {
  if (s0 + 90 + 26 > b.len) return null;
  const at = (s: number) => {
    for (let i = 1; i < b.pts.length; i++) if (b.cum[i] >= s) {
      const t = (s - b.cum[i - 1]) / Math.max(1e-6, b.cum[i] - b.cum[i - 1]), A = b.pts[i - 1], B = b.pts[i];
      const dx = B[0] - A[0], dz = B[1] - A[1], l = Math.hypot(dx, dz) || 1;
      return { x: A[0] + dx * t, z: A[1] + dz * t, dx: dx / l, dz: dz / l };
    }
    const A = b.pts[b.pts.length - 1]; return { x: A[0], z: A[1], dx: 1, dz: 0 };
  };
  return {
    name: 'flyover', dur: 9, fov: 38, dof: 0.18,
    at(k, cam) {
      const p = at(s0 + k * 26), q = at(Math.min(b.len, s0 + 90 + k * 26));
      const off = b.hw + gap, y = c.world.deckY(b as never, s0 + k * 26);
      cam.position.set(p.x - p.dz * off * side, Math.max(2.2, y * 0.45 + 1.5), p.z + p.dx * off * side);
      look(cam, q.x, y + 2, q.z);
      return Math.hypot(q.x - cam.position.x, q.z - cam.position.z) * 0.5;
    },
  };
}

/** a slow orbit round the player character, standing idle on the pavement */
function heroOrbit(c: CineCtx): Shot | null {
  const h = c.player.h, flip = Math.random() < 0.5 ? 1 : -1;
  const angles = [0.5, -0.5, 0.9, -0.9, 0.2, -0.2, 1.4, -1.4].map((d) => h + d * flip);
  return firstClear(c.world, (i) => heroShot(c, angles[i]), angles.length, KS, 0.6, true) ?? firstClear(c.world, (i) => heroShot(c, angles[i]), angles.length, KS, 0.6);
}
function heroShot(c: CineCtx, a0: number): Shot {
  return {
    name: 'hero', dur: 9, fov: 30, dof: 0.85,
    at(k, cam) {
      const p = c.player, a = a0 + (k - 0.5) * 0.7, d = lerp(5.2, 4.4, k);
      cam.position.set(p.x + Math.cos(a) * d, p.y + 1.45, p.z + Math.sin(a) * d);
      look(cam, p.x, p.y + 1.25, p.z);
      return d;
    },
  };
}

/* ---------------------------------------------------------------- the character introduction (~7 s) */

export const INTRO_DUR = 7.4;
/** when the name card shows / hides (seconds) */
export const INTRO_CARD = [3.3, 7.0];

export function introShots(c: CineCtx): Shot[] {
  // the side with a clear view of the player (a wall or fence beside the pavement must not fill the frame)
  for (const side of [1, -1]) {
    const shots = introPair(c, side);
    if (shots.every((s) => clearShot(c.world, s, KS, 0.6, true))) return shots;
  }
  for (const side of [1, -1]) {
    const shots = introPair(c, side);
    if (shots.every((s) => clearShot(c.world, s, KS, 0.6))) return shots;
  }
  return introPair(c, 1);
}
function introPair(c: CineCtx, side: number): Shot[] {
  const p = c.player;
  const fx = Math.cos(p.h), fz = Math.sin(p.h), sx = -fz * side, sz = fx * side;
  return [
    {   // 1: low, behind and to the side, pushing in past the shoulder; the city out of focus beyond
      name: 'intro-back', dur: 3.1, fov: 34, dof: 0.9,
      at(k, cam) {
        const e = ease(k), d = lerp(4.6, 3.0, e);
        cam.position.set(p.x - fx * d + sx * lerp(1.6, 1.1, e), p.y + lerp(0.75, 1.3, e), p.z - fz * d + sz * lerp(1.6, 1.1, e));
        look(cam, p.x + fx * 2 + sx * 0.4, p.y + lerp(1.2, 1.55, e), p.z + fz * 2 + sz * 0.4);
        return d * 0.95;
      },
    },
    {   // 2: round to the front, a slow arc to a medium close-up at eye height
      name: 'intro-front', dur: INTRO_DUR - 3.1, fov: 30, dof: 1,
      at(k, cam) {
        const e = ease(k), a = Math.atan2(fz, fx) + lerp(0.75, 0.22, e) * side, d = lerp(3.4, 2.5, e);
        cam.position.set(p.x + Math.cos(a) * d, p.y + lerp(1.35, 1.62, e), p.z + Math.sin(a) * d);
        look(cam, p.x, p.y + lerp(1.4, 1.58, e), p.z);
        return d;
      },
    },
  ];
}

/* ---------------------------------------------------------------- the director */

export class Director {
  private shot: Shot | null = null;
  private t = 0;
  private queue: Shot[] = [];
  private i = 0;
  /** 0 = clear, 1 = black (cuts between shots) */
  fade = 1;
  focus = 10; dof = 0;
  mode: 'menu' | 'intro' | 'idle' = 'idle';
  private order = ['parliament', 'car', 'hero', 'flyover', 'flag', 'car'];
  constructor(private c: CineCtx) {}

  startMenu() { this.mode = 'menu'; this.queue = []; this.shot = null; this.t = 0; this.fade = 1; }
  startIntro() { this.mode = 'intro'; this.queue = introShots(this.c); this.shot = this.queue.shift()!; this.t = 0; this.fade = 1; }
  /** seconds into the intro (for the name card) */
  introT = 0;
  get introDone() { return this.mode === 'intro' && !this.shot && !this.queue.length; }

  private nextMenuShot(): Shot {
    for (let tries = 0; tries < this.order.length; tries++) {
      const n = this.order[this.i++ % this.order.length];
      const s = n === 'parliament' ? parliamentArc(this.c) : n === 'car' ? carTrack(this.c) : n === 'hero' ? heroOrbit(this.c)
        : n === 'flyover' ? flyover(this.c) : flagCrane(this.c);
      if (s) return s;
    }
    return parliamentArc(this.c);
  }

  /** move the camera; dt seconds */
  update(dt: number, cam: THREE.PerspectiveCamera) {
    if (this.mode === 'idle') return;
    if (this.mode === 'intro') this.introT += dt;
    if (!this.shot) {
      if (this.mode === 'menu') { this.shot = this.nextMenuShot(); this.t = 0; }
      else return;
    }
    const s = this.shot;
    this.t += dt;
    const k = Math.min(1, this.t / s.dur);
    if (Math.abs(cam.fov - s.fov) > 0.01) { cam.fov = s.fov; cam.updateProjectionMatrix(); }
    this.focus = s.at(k, cam, dt);
    this.dof = s.dof;
    // fades: in over 0.7 s at the start of a shot, out over 0.7 s at its end (the intro cuts hard between its shots)
    const FI = 0.7;
    if (this.mode === 'menu') this.fade = 1 - Math.max(0, Math.min(1, this.t / FI, (s.dur - this.t) / FI));
    else {
      const fin = Math.min(1, this.introT / 0.6);
      const fout = this.queue.length ? 1 : Math.min(1, (s.dur - this.t) / 0.6);
      this.fade = 1 - Math.max(0, Math.min(fin, fout));
    }
    if (k >= 1) { this.shot = this.queue.shift() ?? null; this.t = 0; }
  }
}
