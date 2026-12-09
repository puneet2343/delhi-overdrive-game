import * as THREE from 'three';
import { Builder, clamp, pick } from './util';
import type { World, GRef } from './world';
import { vehicleModel, seatedHuman, SeatKind } from './models';

export type VType = 'auto' | 'erick' | 'car' | 'bike' | 'bus' | 'truck' | 'police' | 'sport';

export interface Spec {
  name: string; maxSpeed: number; accel: number; brake: number; steer: number; wheelbase: number;
  radius: number; halfLen: number; mass: number; camDist: number; camHeight: number;
}
export const SPECS: Record<VType, Spec> = {
  auto:   { name: 'Auto Rickshaw', maxSpeed: 17, accel: 4.2, brake: 9, steer: 0.62, wheelbase: 1.9, radius: 0.9, halfLen: 1.35, mass: 1, camDist: 6.5, camHeight: 2.8 },
  erick:  { name: 'E-Rickshaw', maxSpeed: 11, accel: 3, brake: 8, steer: 0.6, wheelbase: 1.9, radius: 0.85, halfLen: 1.4, mass: 1, camDist: 6.5, camHeight: 2.8 },
  car:    { name: 'Hatchback', maxSpeed: 38, accel: 7.5, brake: 14, steer: 0.55, wheelbase: 2.4, radius: 1.0, halfLen: 1.85, mass: 1.5, camDist: 7.5, camHeight: 2.9 },
  bike:   { name: 'Motorbike', maxSpeed: 34, accel: 9, brake: 13, steer: 0.6, wheelbase: 1.3, radius: 0.55, halfLen: 1.0, mass: 0.6, camDist: 5.5, camHeight: 2.4 },
  bus:    { name: 'City Bus', maxSpeed: 22, accel: 3, brake: 8, steer: 0.5, wheelbase: 6, radius: 1.45, halfLen: 5.6, mass: 6, camDist: 15, camHeight: 5.5 },
  truck:  { name: 'Goods Truck', maxSpeed: 24, accel: 3.4, brake: 8, steer: 0.5, wheelbase: 4.2, radius: 1.3, halfLen: 3.6, mass: 4, camDist: 12, camHeight: 4.8 },
  sport:  { name: 'Supercar', maxSpeed: 78, accel: 15, brake: 20, steer: 0.5, wheelbase: 2.7, radius: 1.0, halfLen: 2.2, mass: 1.6, camDist: 7.2, camHeight: 2.5 },
  police: { name: 'Police Car', maxSpeed: 42, accel: 9, brake: 15, steer: 0.56, wheelbase: 2.5, radius: 1.0, halfLen: 2.0, mass: 1.6, camDist: 7.5, camHeight: 2.9 },
};

const TYRE = 0x1d1c1b, GLASS = 0x2f4250, CHROME = 0xb9bcbf, SKIN = [0x8d5a3b, 0xa56b45, 0x7a4b2f, 0xc08860];

function wheel(b: Builder, x: number, z: number, r: number, w: number) {
  b.cyl(r, r, w, TYRE, x, r, z, 8, Math.PI / 2);
}
function driver(b: Builder, x: number, y: number, z = 0, shirt = 0xe9e3d3) {
  b.box(0.5, 0.6, 0.45, shirt, x, y + 0.3, z);
  b.sphere(0.17, pick(SKIN), x, y + 0.78, z, 8, 6);
  b.box(0.3, 0.08, 0.32, 0x1a1a1a, x, y + 0.93, z);
}

const CAR_COLOURS = [0xf2f2f0, 0xc9cbcd, 0x9a1f1f, 0x2b4f8c, 0x6d6f72, 0x1f1f22, 0xe5d9c0, 0x7a2a3a];

function model(type: VType, colour?: number): { body: THREE.Mesh; lights?: THREE.Mesh[] } {
  const b = new Builder();
  let lights: THREE.Mesh[] | undefined;
  switch (type) {
    case 'auto': {
      const body = 0x2e8b3a, top = 0xf2c418;
      b.box(2.3, 0.55, 1.3, body, 0, 0.6, 0);               // floor tub
      b.box(0.7, 0.9, 1.25, body, 0.9, 1.1, 0);              // front cowl
      b.box(0.08, 0.55, 1.1, GLASS, 1.22, 1.75, 0);          // windscreen
      b.box(1.9, 0.12, 1.4, top, -0.05, 2.15, 0);            // canopy roof
      b.box(1.1, 1.0, 0.06, top, -0.45, 1.6, 0.68);
      b.box(1.1, 1.0, 0.06, top, -0.45, 1.6, -0.68);
      b.box(0.08, 1.2, 1.36, top, -1.0, 1.55, 0);
      b.box(0.6, 0.45, 1.1, 0x3a2a20, -0.55, 1.05, 0);       // rear seat
      b.box(0.15, 0.05, 0.6, CHROME, 1.1, 1.62, 0);          // handlebar
      wheel(b, 1.05, 0, 0.3, 0.22);
      wheel(b, -0.75, 0.62, 0.3, 0.22);
      wheel(b, -0.75, -0.62, 0.3, 0.22);
      b.box(0.06, 0.18, 0.3, 0xfff3c0, 1.27, 1.0, 0);
      break;
    }
    case 'erick': {
      const c = colour ?? pick([0x2f7fc1, 0x2e9b5a, 0xd04a2a]);
      b.box(2.4, 0.4, 1.15, c, 0, 0.55, 0);
      b.box(0.5, 0.9, 1.1, c, 1.0, 1.0, 0);
      b.box(2.4, 0.1, 1.25, 0xeeeeee, 0, 2.05, 0);
      for (const [x, z] of [[1.15, 0.56], [1.15, -0.56], [-1.15, 0.56], [-1.15, -0.56]]) b.cyl(0.035, 0.035, 1.3, CHROME, x, 1.4, z, 4);
      b.box(0.5, 0.4, 1.05, 0x5a3a28, 0.1, 0.95, 0);
      b.box(0.5, 0.4, 1.05, 0x5a3a28, -0.8, 0.95, 0);
      wheel(b, 1.05, 0, 0.28, 0.18);
      wheel(b, -0.85, 0.55, 0.28, 0.18);
      wheel(b, -0.85, -0.55, 0.28, 0.18);
      break;
    }
    case 'car': case 'police': case 'sport': {
      const c = type === 'police' ? 0xf4f4f2 : colour ?? pick(CAR_COLOURS);
      b.box(3.7, 0.7, 1.65, c, 0, 0.72, 0);
      b.box(2.2, 0.62, 1.5, c, -0.3, 1.38, 0);
      b.box(0.08, 0.5, 1.4, GLASS, 0.82, 1.38, 0, 0, 0, 0.5);
      b.box(0.08, 0.5, 1.4, GLASS, -1.42, 1.38, 0, 0, 0, -0.4);
      b.box(2.0, 0.45, 1.52, GLASS, -0.3, 1.38, 0);
      b.box(2.24, 0.06, 1.46, c, -0.3, 1.72, 0);
      b.box(0.1, 0.18, 0.4, 0xfff6d0, 1.86, 0.85, 0.55).box(0.1, 0.18, 0.4, 0xfff6d0, 1.86, 0.85, -0.55);
      b.box(0.1, 0.16, 0.3, 0xc0201a, -1.86, 0.9, 0.6).box(0.1, 0.16, 0.3, 0xc0201a, -1.86, 0.9, -0.6);
      b.box(0.12, 0.2, 1.7, 0x2a2a2a, 1.85, 0.5, 0).box(0.12, 0.2, 1.7, 0x2a2a2a, -1.85, 0.5, 0);
      for (const [x, z] of [[1.2, 0.78], [1.2, -0.78], [-1.2, 0.78], [-1.2, -0.78]]) wheel(b, x, z, 0.32, 0.22);
      if (type === 'police') {
        b.box(3.72, 0.22, 1.67, 0x1d3f8f, 0, 0.82, 0);    // blue band
        b.box(3.72, 0.08, 1.67, 0xd0302a, 0, 0.98, 0);    // red pin-stripe
        b.box(0.5, 0.12, 1.2, 0x222222, -0.3, 1.8, 0);
        const red = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.16, 0.55), new THREE.MeshBasicMaterial({ color: 0xff2020 }));
        const blue = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.16, 0.55), new THREE.MeshBasicMaterial({ color: 0x2050ff }));
        red.position.set(-0.3, 1.92, 0.3); blue.position.set(-0.3, 1.92, -0.3);
        lights = [red, blue];
      }
      break;
    }
    case 'bike': {
      const c = colour ?? pick([0x1a1a1a, 0xb01818, 0x1f3f8a, 0x555555]);
      b.box(1.0, 0.35, 0.3, c, 0, 0.75, 0);
      b.box(0.55, 0.14, 0.32, 0x1a1a1a, -0.3, 0.98, 0);   // seat
      b.box(0.5, 0.3, 0.32, c, 0.35, 0.98, 0);            // tank
      b.box(0.08, 0.6, 0.06, CHROME, 0.75, 0.85, 0);
      b.box(0.06, 0.05, 0.7, CHROME, 0.72, 1.18, 0);
      b.box(0.12, 0.15, 0.15, 0xfff6d0, 0.85, 1.0, 0);
      b.cyl(0.32, 0.32, 0.12, TYRE, 0.78, 0.32, 0, 10, Math.PI / 2);
      b.cyl(0.32, 0.32, 0.14, TYRE, -0.62, 0.32, 0, 10, Math.PI / 2);
      b.box(0.5, 0.1, 0.1, CHROME, -0.4, 0.45, 0.14);
      break;
    }
    case 'bus': {
      const c = colour ?? pick([0x2e8b46, 0xc8452a, 0x2b6cb0]);
      b.box(11.2, 2.6, 2.55, c, 0, 1.75, 0);
      b.box(11.22, 0.9, 2.57, GLASS, 0, 2.3, 0);
      b.box(11.24, 0.3, 2.58, 0xf2efe6, 0, 3.0, 0);           // white roof band
      b.box(11.0, 0.12, 2.4, 0xdedad0, 0, 3.12, 0);
      b.box(0.08, 1.4, 2.3, GLASS, 5.6, 2.15, 0);
      b.box(1.0, 1.9, 0.05, 0x333333, 3.6, 1.5, 1.28);        // doors (kerb side = left)
      b.box(1.0, 1.9, 0.05, 0x333333, -1.4, 1.5, 1.28);
      b.box(1.2, 0.3, 0.05, 0xffb000, 4.8, 2.95, 1.29);       // route board
      b.box(0.06, 0.3, 1.6, 0xffb000, 5.62, 2.95, 0);
      b.box(11.22, 0.25, 2.57, 0xf2efe6, 0, 0.75, 0);
      for (const [x, z] of [[3.8, 1.1], [3.8, -1.1], [-3.4, 1.1], [-3.4, -1.1]]) wheel(b, x, z, 0.5, 0.35);
      break;
    }
    case 'truck': {
      const cab = colour ?? pick([0xe0731a, 0xd6b21e, 0x2c7a3f]);
      const box = pick([0x2a5ca8, 0xb22a2a, 0x2d8a4e]);
      b.box(2.0, 2.2, 2.3, cab, 2.6, 1.6, 0);
      b.box(0.08, 0.8, 2.0, GLASS, 3.62, 2.1, 0);
      b.box(5.0, 2.4, 2.4, box, -1.1, 1.9, 0);
      b.box(5.02, 0.3, 2.42, 0xf5d000, -1.1, 2.9, 0);          // painted stripes
      b.box(5.02, 0.2, 2.42, 0xe03a8a, -1.1, 1.2, 0);
      b.box(0.1, 0.8, 1.6, 0xf2f2f2, -3.62, 1.9, 0);
      b.box(7.2, 0.3, 2.2, 0x2a2a2a, 0, 0.7, 0);
      for (const [x, z] of [[2.6, 1.05], [2.6, -1.05], [-1.8, 1.05], [-1.8, -1.05], [-2.9, 1.05], [-2.9, -1.05]]) wheel(b, x, z, 0.48, 0.3);
      break;
    }
  }
  const body = b.mesh();
  body.castShadow = true;
  return { body, lights };
}

function riderModel(type: VType): THREE.Mesh {
  const b = new Builder();
  const shirt = type === 'police' ? 0xb8a27a : pick([0xe9e3d3, 0x3b5f8f, 0x8f3b3b, 0xd9c27a, 0x444444]);
  if (type === 'bike') driver(b, -0.2, 0.95, 0, shirt);
  else if (type === 'auto' || type === 'erick') driver(b, 0.75, 0.85, 0, shirt);
  else if (type === 'bus') driver(b, 4.9, 1.3, 0.6, shirt);
  else if (type === 'truck') driver(b, 2.7, 1.3, 0.5, shirt);
  else driver(b, 0.1, 0.75, 0.38, shirt);
  return b.mesh();
}

/* ---- damage you can see: bullet holes, cracked / smashed glass, dents ---- */
const holeGeo = new THREE.CircleGeometry(0.03, 10);
const holeMat = new THREE.MeshStandardMaterial({ color: 0x0b0b0b, roughness: 0.9, metalness: 0.2, polygonOffset: true, polygonOffsetFactor: -4 });
let crackTex: THREE.CanvasTexture | null = null;
function crackedGlass(): THREE.MeshStandardMaterial {
  if (!crackTex) {
    const c = document.createElement('canvas'); c.width = c.height = 512;
    const g = c.getContext('2d')!;
    g.fillStyle = 'rgba(200,215,225,0.35)'; g.fillRect(0, 0, 512, 512);
    g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 1.4;
    for (let k = 0; k < 7; k++) {   // spider-web cracks around a few impact points
      const cx = Math.random() * 512, cy = Math.random() * 512;
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2 + Math.random() * 0.4; let x = cx, y = cy;
        g.beginPath(); g.moveTo(x, y);
        for (let j = 0; j < 6; j++) { x += Math.cos(a + (Math.random() - 0.5) * 0.6) * 18; y += Math.sin(a + (Math.random() - 0.5) * 0.6) * 18; g.lineTo(x, y); }
        g.stroke();
      }
      for (let r = 14; r < 80; r += 20) { g.beginPath(); g.arc(cx, cy, r + Math.random() * 6, 0, Math.PI * 2); g.globalAlpha = 0.45; g.stroke(); g.globalAlpha = 1; }
    }
    crackTex = new THREE.CanvasTexture(c); crackTex.wrapS = crackTex.wrapT = THREE.RepeatWrapping; crackTex.colorSpace = THREE.SRGBColorSpace;
  }
  return new THREE.MeshStandardMaterial({ map: crackTex, transparent: true, opacity: 0.85, roughness: 0.3, metalness: 0.2, depthWrite: false, side: THREE.DoubleSide });
}
const isGlass = (m: THREE.Mesh) => { const mt = m.material as THREE.MeshStandardMaterial; return !!mt && (mt.transparent && mt.opacity < 0.7 || /glass|window|_gla/i.test(mt.name ?? '')); };

export interface AIState {
  ref: GRef; s: number; lane: number; target: number; pushX: number; pushZ: number; wait: number;
  /** the road chosen for after the coming junction (so the driver can slow down and swing into it) */
  next?: GRef; nextLane?: number; turn?: number;
  /** the road just left, for the second half of the corner */
  prev?: GRef; prevLane?: number;
}

export class Vehicle {
  group = new THREE.Group();
  spec: Spec;
  x = 0; z = 0; y = 0.08; h = 0; speed = 0; steerVis = 0;
  driver: 'player' | 'ai' | 'police' | null = null;
  ai: AIState | null = null;
  lights?: THREE.Mesh[];
  rider: THREE.Mesh;
  hornUntil = 0;
  /** gunfire nearby: drives off fast (s) / road rage at the player (s) */
  panicT = 0; rageT = 0;
  /** driver temperament: 0 calm .. 1 aggressive (faster, tailgates, honks, cuts corners, road rage) */
  aggr = Math.random() < 0.25 ? 0.7 + Math.random() * 0.3 : Math.random() * 0.4;
  /** police car stopped, officers out on foot */
  deployed = false;
  stuckT = 0; reverseT = 0;
  path: { x: number; z: number }[] = []; pathT = 0;
  lastImpact = 0;
  dead = false;
  realModel = false;
  hp = 100;
  burnT = -1;      // >= 0: on fire, explodes at 4 s
  wrecked = false;
  /** Burnt-out shell: blacken every material once. */
  wreck() {
    this.wrecked = true; this.speed = 0; this.ai = null;
    if (this.lights) this.lights.forEach((l) => (l.visible = false));
    this.rider.visible = false;
    this.group.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mats = (Array.isArray(m.material) ? m.material : [m.material]).map((mt) => {
        const c = (mt as THREE.MeshStandardMaterial).clone();
        if (c.color) c.color.multiplyScalar(0.12);
        c.roughness = 1; c.metalness = 0.2; if (c.emissive) c.emissive.setHex(0);
        return c;
      });
      m.material = Array.isArray(m.material) ? mats : mats[0];
    });
  }

  constructor(public type: VType, colour?: number) {
    this.spec = SPECS[type];
    this.group.rotation.order = 'YXZ'; // yaw, then lean about the forward axis (bikes)
    const real = vehicleModel(type);
    const m = real ? { body: real, lights: undefined as THREE.Mesh[] | undefined } : model(type, colour);
    if (real && type === 'police') {
      const h = real.userData.height as number;
      const red = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.14, 0.5), new THREE.MeshBasicMaterial({ color: 0xff2020 }));
      const blue = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.14, 0.5), new THREE.MeshBasicMaterial({ color: 0x2050ff }));
      red.position.set(-0.1, h - 0.1, 0.25); blue.position.set(-0.1, h - 0.1, -0.25); red.scale.setScalar(0.6); blue.scale.setScalar(0.6);
      m.lights = [red, blue];
    }
    this.realModel = !!real;
    if (real) {
      real.userData.shared = true;   // geometry shared with every car of this model
      const flip = Math.abs((real.children[0]?.rotation.y ?? 0)) > 1;   // model turned round in its holder
      real.traverse((o) => { if (o.userData.wheel && o.userData.r) this.wheels.push({ m: o, front: o.userData.front !== flip, r: o.userData.r, sign: flip ? -1 : 1 }); });
    }
    this.group.add(m.body);
    this.lights = m.lights;
    if (m.lights) m.lights.forEach((l) => this.group.add(l));
    this.rider = riderModel(type);
    this.group.add(this.rider);
    this.rider.visible = false;
  }

  get dirX() { return Math.cos(this.h); }
  get dirZ() { return Math.sin(this.h); }

  setDriver(d: Vehicle['driver']) {
    this.driver = d;
    const open = this.type === 'bike' || this.type === 'auto' || this.type === 'erick';
    this.rider.visible = !this.realModel && (d === 'ai' || d === 'police' || (d === 'player' && open));
  }

  /** Collision circles along the body (overlapping circles approximate the box). */
  circles(): { x: number; z: number; r: number }[] {
    const s = this.spec;
    const span = Math.max(0, 2 * (s.halfLen - s.radius));
    const n = span < 0.2 ? 1 : Math.ceil(span / (s.radius * 1.1)) + 1;
    if (n === 1) return [{ x: this.x, z: this.z, r: s.radius }];
    const out = [];
    for (let i = 0; i < n; i++) {
      const t = (i / (n - 1) - 0.5) * span;
      out.push({ x: this.x + this.dirX * t, z: this.z + this.dirZ * t, r: s.radius });
    }
    return out;
  }

  /* ---------------- rigid-body driving model ----------------
     World velocity (vx, vz) + yaw rate w. Tyres push the sideways part of the velocity to zero
     (less with the handbrake -> drift), steering sets a target yaw rate limited by grip (understeer
     at speed), engine force falls off near top speed, body pitches/rolls with the forces. */
  vx = 0; vz = 0; w = 0;
  /* vertical + tumble state: cars can jump, fall off ledges, roll over and land on their roof */
  vy = 0; airborne = false; flipped = false;
  pitch = 0; roll = 0; wp = 0; wr = 0;
  private groundPitch = 0;
  landImpact = 0;
  /* ---------------- tyres: front-left, front-right, rear-left, rear-right (right = local +z side) */
  flat = [false, false, false, false];
  get flatCount() { return this.flat.filter(Boolean).length; }
  /** Burst the tyre nearest a world point (a shot, a blast). Returns true if one went flat. */
  puncture(wx: number, wz: number): boolean {
    if (this.wrecked || this.type === 'bike') return false;
    const fx = Math.cos(this.h), fz = Math.sin(this.h), dx = wx - this.x, dz = wz - this.z;
    const along = dx * fx + dz * fz, lat = -dx * fz + dz * fx;
    if (Math.abs(along) < this.spec.halfLen * 0.2) return false;   // middle of the car: no wheel there
    const i = (along > 0 ? 0 : 2) + (lat > 0 ? 1 : 0);
    if (this.flat[i]) return false;
    this.flat[i] = true;
    this.sinkWheels();
    return true;
  }
  /** Flat tyres sit lower: drop that wheel on its rim. */
  private sinkWheels() {
    if (!this.wheels.length) return;
    this.group.updateMatrixWorld(true);
    const fx = Math.cos(this.h), fz = Math.sin(this.h), p = new THREE.Vector3();
    for (const w of this.wheels) {
      if (w.ci === undefined) {
        w.m.getWorldPosition(p);
        const dx = p.x - this.x, dz = p.z - this.z;
        w.ci = (dx * fx + dz * fz > 0 ? 0 : 2) + (-dx * fz + dz * fx > 0 ? 1 : 0);
        w.baseY = w.m.position.y;
      }
      w.m.position.y = w.baseY! - (this.flat[w.ci] ? w.r * 0.28 : 0);
    }
  }
  /** Throw the vehicle (explosions, big crashes): upward speed, push, spin. */
  launch(vx: number, vy: number, vz: number, spin: number) {
    this.vx += vx; this.vz += vz; this.vy = Math.max(this.vy, vy);
    this.airborne = vy > 0.5 || this.airborne;
    this.wr += (Math.random() - 0.5) * spin * 2; this.wp += (Math.random() - 0.5) * spin; this.w += (Math.random() - 0.5) * spin * 0.6;
  }
  pitchVis = 0; rollVis = 0; slip = 0;
  private accLong = 0; private accLat = 0;
  get mass() { return this.spec.mass; }
  /** Moment of inertia factor for spin from off-centre hits. */
  get inertia() { const s = this.spec; return (s.halfLen * s.halfLen) / 3 + 0.4; }

  drive(dt: number, throttle: number, brake: number, steer: number, handbrake: boolean, world: World): number {
    const s = this.spec;
    if (this.airborne) {   // no grip in the air: keep momentum, spin freely
      this.x += this.vx * dt; this.z += this.vz * dt;
      this.h += this.w * dt; this.w *= 1 - 0.3 * dt;
      this.steerVis += (clamp(steer, -1, 1) * s.steer - this.steerVis) * Math.min(1, dt * 5);
      return this.collideWorld(world, dt);
    }
    if (this.flipped) { throttle = 0; brake = 1; steer = 0; handbrake = true; }
    const two = this.type === 'bike';
    const heavy = this.type === 'bus' || this.type === 'truck';
    const nFlat = this.flatCount;
    const mu = (two ? 10 : heavy ? 5.5 : this.type === 'auto' || this.type === 'erick' ? 6.5 : this.type === 'sport' ? 12 : 9.5) * (1 - 0.13 * nFlat);   // max sideways accel (m/s^2)
    let fx = Math.cos(this.h), fz = Math.sin(this.h);
    let vF = this.vx * fx + this.vz * fz, vL = this.vx * -fz + this.vz * fx;
    // ---- longitudinal
    let a = 0;
    if (throttle > 0) {
      if (vF < -0.5) a += throttle * s.brake;
      else a += throttle * s.accel * (1 - 0.15 * nFlat) * Math.max(0, 1 - (vF / (s.maxSpeed * (1 - 0.14 * nFlat))) ** 2) * (vF < 4 ? 1.25 : 1);
    }
    if (brake > 0) {
      if (vF > 0.5) a -= brake * s.brake;
      else if (vF > -s.maxSpeed * 0.3) a -= brake * s.accel * 0.7;
    }
    if (handbrake) a -= Math.sign(vF) * Math.min(Math.abs(vF) / dt, 5);
    a -= Math.sign(vF) * (0.35 + 0.0028 * vF * vF) + (throttle === 0 && brake === 0 ? Math.sign(vF) * 0.9 : 0);
    const nvF = vF + a * dt;
    vF = (brake > 0 && vF > 0.5 && nvF < 0) || (throttle > 0 && vF < -0.5 && nvF > 0) || (throttle === 0 && brake === 0 && Math.sign(nvF) !== Math.sign(vF)) ? 0 : nvF;
    if (world.inWater(this.x, this.z) && this.y < 0.5) vF *= 1 - 2.5 * dt;
    // ---- steering: speed-sensitive lock, yaw rate limited by tyre grip
    const sp = Math.abs(vF);
    const lock = s.steer * (1 - 0.6 * Math.min(1, sp / s.maxSpeed));
    const sv = clamp(steer, -1, 1) * lock;
    this.steerVis += (sv - this.steerVis) * Math.min(1, dt * (steer === 0 ? 7 : 5));
    let target = (vF / s.wheelbase) * Math.tan(this.steerVis);
    const maxYaw = (handbrake ? mu * 1.9 : mu * 1.05) / Math.max(3, sp);
    target = clamp(target, -maxYaw, maxYaw);
    // flat tyres drag the car towards their side and make it wobble
    if (nFlat) {
      const side = (this.flat[1] ? 1 : 0) + (this.flat[3] ? 0.6 : 0) - (this.flat[0] ? 1 : 0) - (this.flat[2] ? 0.6 : 0);
      const k = Math.min(1, sp / 12) * Math.sign(vF);
      target += side * 0.22 * k + Math.sin(this.x * 0.9 + this.z * 0.7) * 0.05 * nFlat * k;
    }
    if (handbrake && sp > 6) target *= 1.45;                      // rear steps out
    this.w += (target - this.w) * Math.min(1, dt * (handbrake ? 3.5 : sp < 3 ? 12 : 6.5));
    // velocity stays in the world while the body yaws: that difference is the slide
    this.vx = fx * vF - fz * vL; this.vz = fz * vF + fx * vL;
    this.h += this.w * dt;
    fx = Math.cos(this.h); fz = Math.sin(this.h);
    vF = this.vx * fx + this.vz * fz; vL = this.vx * -fz + this.vz * fx;
    // ---- tyres: kill sideways velocity (slowly while drifting = slide)
    const grip = handbrake ? 1.2 : this.slip > 0.3 ? 3.6 : 9;
    const maxLat = mu * dt * (handbrake ? 0.45 : this.slip > 0.3 ? 0.8 : 1.5);
    const dl = vL * (1 - Math.exp(-grip * dt));
    vL -= clamp(dl, -maxLat, maxLat);
    // part of the scrubbed sideways speed carries on forward (keeps drifts flowing)
    if (!handbrake) vF += Math.abs(dl) * 0.1 * Math.sign(vF);
    this.slip += ((Math.abs(vL) > 2 ? 1 : 0) - this.slip) * Math.min(1, dt * 4);
    this.vx = fx * vF - fz * vL;
    this.vz = fz * vF + fx * vL;
    this.speed = vF;
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    // body motion (suspension feel)
    this.accLong += (a - this.accLong) * Math.min(1, dt * 5);
    this.accLat += (vF * this.w - this.accLat) * Math.min(1, dt * 5);
    return this.collideWorld(world, dt);
  }

  /** AI cars move on rails; keep their velocity in sync so crashes with them are physical. */
  setKinematic(vxNew: number, vzNew: number, dt: number) {
    this.accLong += ((Math.hypot(vxNew, vzNew) - Math.hypot(this.vx, this.vz)) / Math.max(dt, 1e-3) - this.accLong) * Math.min(1, dt * 4);
    this.vx = vxNew; this.vz = vzNew; this.w = 0;
  }

  /** Bounce off buildings/trees/pillars; off-centre hits spin the vehicle. Returns impact speed. */
  collideWorld(world: World, dt = 1 / 60): number {
    let impact = 0;
    for (const c of this.circles()) {
      const p = { x: c.x, z: c.z };
      const r = world.resolveCircle(p, c.r, this.y);
      if (!r.hit) continue;
      this.x += p.x - c.x; this.z += p.z - c.z;
      // contact point velocity (includes spin)
      const ox = c.x - this.x, oz = c.z - this.z;
      const cvx = this.vx - this.w * oz, cvz = this.vz + this.w * ox;
      const vn = cvx * r.nx + cvz * r.nz;
      if (vn >= 0) continue;
      impact = Math.max(impact, -vn);
      const e = -vn > 8 ? 0.15 : 0.3;
      const j = -(1 + e) * vn;
      const jx = r.nx * j, jz = r.nz * j;
      this.vx += jx; this.vz += jz;
      // scrape: lose some speed along the wall
      const tx = -r.nz, tz = r.nx, vt = this.vx * tx + this.vz * tz;
      this.vx -= tx * vt * 0.25; this.vz -= tz * vt * 0.25;
      this.w += ((ox + r.nx * c.r) * jz - (oz + r.nz * c.r) * jx) / this.inertia * 0.5;
    }
    if (impact > 0) this.speed = this.vx * this.dirX + this.vz * this.dirZ;
    return Math.max(impact, this.vertical(world, dt));
  }

  /** Gravity, leaving the ground over crests / ledges, landing, and tilt on slopes. Returns landing impact. */
  private vertical(world: World, dt: number): number {
    const s = this.spec;
    const ny = world.heightAt(this.x, this.z, this.y);
    let impact = 0;
    if (!this.airborne) {
      const want = (ny - this.y) / dt;   // vertical speed needed to stay on the road
      if ((this.vy > 1.2 && want < this.vy - 9.8 * dt * 2.5) || ny < this.y - 0.45) this.airborne = true;   // crest at speed / off a ledge
      else {
        this.vy = clamp(want, -25, 25);
        this.y = ny;
        // nose follows the road slope (flyover ramps)
        const fx = Math.cos(this.h), fz = Math.sin(this.h), hl = s.halfLen * 0.8;
        const a = world.heightAt(this.x + fx * hl, this.z + fz * hl, this.y), b = world.heightAt(this.x - fx * hl, this.z - fz * hl, this.y);
        this.groundPitch += (Math.atan2(a - b, hl * 2) - this.groundPitch) * Math.min(1, dt * 10);
        // back on the wheels after a tumble (unless it is lying on its roof)
        if (!this.flipped) {
          this.wr += (-this.roll * 60 - this.wr * 9) * dt; this.wp += (-this.pitch * 60 - this.wp * 9) * dt;
          this.roll += this.wr * dt; this.pitch += this.wp * dt;
          if (Math.abs(this.roll) < 0.002 && Math.abs(this.wr) < 0.01) { this.roll = 0; this.wr = 0; }
        }
      }
    }
    if (this.airborne) {
      this.vy -= 9.8 * dt;
      this.y += this.vy * dt;
      this.roll += this.wr * dt; this.pitch += this.wp * dt;
      this.wp -= 0.35 * dt;   // nose drops a little in flight
      if (this.y <= ny) {
        this.y = ny;
        impact = -this.vy;
        const rollN = Math.atan2(Math.sin(this.roll), Math.cos(this.roll));
        if (Math.abs(rollN) > 1.35 && this.type !== 'bike') {   // came down on its side / roof
          this.flipped = true; this.roll = Math.sign(rollN) * Math.PI; this.pitch = 0; this.wr = this.wp = 0;
        } else { this.roll = rollN; this.wr *= -0.3; this.wp *= -0.3; }
        if (impact > 4) { this.vy = impact * 0.22; this.vx *= 0.8; this.vz *= 0.8; }
        else { this.vy = 0; this.airborne = false; }
      }
    }
    this.landImpact = impact;
    return impact > 3 ? impact * 0.8 : 0;
  }

  private holes = 0;
  private ray = new THREE.Raycaster();
  /** Body parts that take damage (not wheels, not the person in the seat). */
  private bodyMeshes(): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    const walk = (o: THREE.Object3D) => {
      if (o === this.seat || o.userData.wheel || o === this.rider) return;
      const m = o as THREE.Mesh;
      if (m.isMesh && !(m as THREE.SkinnedMesh).isSkinnedMesh && m.visible) out.push(m);
      for (const c of o.children) walk(c);
    };
    walk(this.group);
    return out;
  }
  /** A bullet from o along d: leaves a hole in the paint or cracks / smashes the glass. */
  bulletHit(o: THREE.Vector3, d: THREE.Vector3): 'glass' | 'smash' | 'body' | null {
    this.group.updateMatrixWorld(true);
    this.ray.set(o, d); this.ray.far = 800;
    const hits = this.ray.intersectObjects(this.bodyMeshes(), false).filter((h) => (h.object as THREE.Mesh).geometry !== holeGeo);
    const h = hits[0];
    if (!h) return null;
    const m = h.object as THREE.Mesh;
    if (isGlass(m) || m.userData.cracked) {
      if (!m.userData.cracked) { m.userData.cracked = true; m.material = crackedGlass(); return 'glass'; }
      if (Math.random() < 0.5) { m.visible = false; return 'smash'; }   // falls out
      return 'glass';
    }
    if (this.holes++ > 60) return 'body';
    const n = h.face ? h.face.normal.clone().transformDirection(m.matrixWorld) : d.clone().negate();
    const hole = new THREE.Mesh(holeGeo, holeMat);
    hole.userData.shared = true;
    this.group.add(hole);
    const p = h.point.clone().addScaledVector(n, 0.004);
    hole.position.copy(this.group.worldToLocal(p.clone()));
    hole.lookAt(p.clone().add(n));
    hole.scale.setScalar(0.7 + Math.random() * 0.6);
    return 'body';
  }
  /** Smash every window (explosions, rolling over). */
  smashGlass() { for (const m of this.bodyMeshes()) if (isGlass(m) || m.userData.cracked) m.visible = false; }
  /** Crumple the body around a world point, pushed in by `depth` metres. */
  dent(wx: number, wy: number, wz: number, depth: number) {
    depth = Math.min(0.2, depth);
    if (depth < 0.01 || !this.realModel) return;
    // a hit right at the centre means "somewhere on the bumper": use the end we were moving towards
    if (Math.hypot(wx - this.x, wz - this.z) < 0.6) {
      const sg = this.speed >= 0 ? 1 : -1, L = this.spec.halfLen * 0.95;
      wx = this.x + Math.cos(this.h) * L * sg; wz = this.z + Math.sin(this.h) * L * sg;
    }
    this.group.updateMatrixWorld(true);
    const P = new THREE.Vector3(wx, wy, wz), inward = new THREE.Vector3(this.x - wx, 0, this.z - wz).normalize();
    const sc = new THREE.Vector3(), lp = new THREE.Vector3(), ld = new THREE.Vector3(), inv = new THREE.Matrix4();
    for (const m of this.bodyMeshes()) {
      if (isGlass(m)) continue;
      if (!m.userData.ownGeo) { m.geometry = m.geometry.clone(); m.userData.ownGeo = true; }   // this car only
      m.getWorldScale(sc);
      const k = 1 / Math.max(1e-4, sc.x), R = 0.75 * k, dep = depth * k;
      inv.copy(m.matrixWorld).invert();
      lp.copy(P).applyMatrix4(inv);
      ld.copy(inward).transformDirection(inv);
      const pos = m.geometry.attributes.position as THREE.BufferAttribute;
      let moved = false;
      for (let i = 0; i < pos.count; i++) {
        const dx = pos.getX(i) - lp.x, dy = pos.getY(i) - lp.y, dz = pos.getZ(i) - lp.z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 > R * R) continue;
        const f = 1 - Math.sqrt(d2) / R, push = dep * f * f * (0.75 + Math.random() * 0.5);
        pos.setXYZ(i, pos.getX(i) + ld.x * push, pos.getY(i) + ld.y * push - dep * 0.15 * f, pos.getZ(i) + ld.z * push);
        moved = true;
      }
      if (moved) { pos.needsUpdate = true; m.geometry.computeBoundingSphere(); }
    }
  }

  /** Name shown to the player (the model's own name for the supercars). */
  get name(): string {
    const k = this.group.children[0]?.userData.key as string | undefined;
    return ({ 'lambo:': 'Lamborghini Aventador Roadster', 'bmw:': 'BMW M4', 'merc:': 'Mercedes SL 65 AMG' } as Record<string, string>)[k ?? ''] ?? this.spec.name;
  }
  /** Camera position, set by the game each frame (drivers are only drawn near the camera). */
  static cam = { x: 0, z: 0 };
  /** which person the player is right now (character switching) */
  static playerModel: string | undefined;
  private seat: THREE.Object3D | null = null;
  private seatPlayer = false;
  private seatName: string | undefined;
  private seatSpot(): { kind: SeatKind; x: number; y: number; z: number } {
    const L = (this.group.children[0]?.userData.length as number | undefined) ?? this.spec.halfLen * 2;
    switch (this.type) {
      case 'bus': return { kind: 'car', x: L / 2 - 1.0, y: 1.35, z: 0.72 };
      case 'truck': return { kind: 'car', x: L / 2 - 1.2, y: 1.4, z: 0.45 };
      case 'auto': case 'erick': return { kind: 'auto', x: 0.2, y: 0.74, z: 0 };
      case 'bike': return { kind: 'bike', x: -0.18, y: 0.8, z: 0 };
      case 'sport': return { kind: 'car', x: -0.1, y: 0.36, z: 0.36 };   // low seat
      default: return { kind: 'car', x: L * 0.02, y: 0.5, z: 0.34 };   // right-hand drive, front seat
    }
  }
  /** A real person at the wheel while someone drives it (created lazily, only near the camera). */
  private updateSeat() {
    const want = this.realModel && !this.wrecked && !this.flipped && (this.driver === 'ai' || this.driver === 'police' || this.driver === 'player');
    const near = Math.hypot(this.x - Vehicle.cam.x, this.z - Vehicle.cam.z) < 90;
    if (!want || !near) { if (this.seat) this.seat.visible = false; return; }
    const isP = this.driver === 'player';
    if (!this.seat || this.seatPlayer !== isP || (isP && this.seatName !== Vehicle.playerModel)) {
      if (this.seat) this.group.remove(this.seat);
      const sp = this.seatSpot();
      this.seat = seatedHuman(sp.kind, sp.y, isP, isP ? Vehicle.playerModel : undefined);
      this.seatPlayer = isP; this.seatName = isP ? Vehicle.playerModel : undefined;
      if (!this.seat) return;
      this.seat.position.set(sp.x, 0, sp.z);
      this.group.add(this.seat);
    }
    this.seat.visible = true;
  }
  private wheels: { m: THREE.Object3D; front: boolean; r: number; sign: number; ci?: number; baseY?: number }[] = [];
  private wheelRot = 0; private lastSync = -1;
  sync(t: number) {
    const sdt = this.lastSync < 0 ? 0 : Math.min(0.1, Math.max(0, t - this.lastSync));
    this.lastSync = t;
    this.updateSeat();
    if (this.wheels.length) {
      // wheels roll with the forward speed (locked when the handbrake slides the car) and the front ones steer
      const vF = this.vx * Math.cos(this.h) + this.vz * Math.sin(this.h);
      const r = this.wheels[0].r;
      this.wheelRot -= (vF / r) * sdt;
      for (const w of this.wheels) {
        w.m.rotation.z = this.wheelRot * w.sign;
        w.m.rotation.y = w.front ? -this.steerVis * 0.9 : 0;
      }
    }
    this.group.position.set(this.x, this.y, this.z);
    this.group.rotation.y = -this.h;
    const heavy = this.type === 'bus' || this.type === 'truck';
    const kP = heavy ? 0.006 : 0.011, kR = heavy ? 0.008 : 0.014;
    this.pitchVis += (clamp(this.accLong * kP, -0.07, 0.06) - this.pitchVis) * 0.18;
    this.rollVis += (clamp(-this.accLat * kR, -0.09, 0.09) - this.rollVis) * 0.18;
    if (this.type === 'bike' && !this.airborne) this.group.rotation.x = clamp(this.accLat * 0.06, -0.7, 0.7) + this.roll;
    else {
      // sagging towards flat tyres
      const fl = this.flat, sag = this.wheels.length || !this.realModel ? 1 : 1;
      const flatRoll = ((fl[1] ? 1 : 0) + (fl[3] ? 1 : 0) - (fl[0] ? 1 : 0) - (fl[2] ? 1 : 0)) * 0.03 * sag;
      const flatPitch = ((fl[2] ? 1 : 0) + (fl[3] ? 1 : 0) - (fl[0] ? 1 : 0) - (fl[1] ? 1 : 0)) * 0.02 * sag;
      this.group.rotation.x = this.rollVis + this.roll + flatRoll; this.group.rotation.z = this.pitchVis + this.pitch + this.groundPitch + flatPitch;
    }
    // keep the body above the road when it is tipped over
    const bodyH = this.type === 'bus' ? 3 : this.type === 'truck' ? 2.8 : this.type === 'bike' ? 1.1 : 1.5;
    this.group.position.y = this.y - this.flatCount * 0.025 + bodyH * 0.5 * (1 - Math.cos(this.roll)) * (this.airborne ? 0.4 : 1) + Math.abs(Math.sin(this.roll)) * 0.9 * (this.airborne ? 0 : 1);
    if (this.lights) {
      const on = Math.floor(t * 6) % 2 === 0;
      const active = this.driver === 'police';
      this.lights[0].visible = active ? on : true;
      this.lights[1].visible = active ? !on : true;
    }
  }
}
