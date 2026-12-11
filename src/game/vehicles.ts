import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Builder, clamp, pick, angleDiff, SHADOW_ONLY_LAYER } from './util';
import type { World, GRef } from './world';
import { vehicleConfig, type VehicleConfig, POWER_MULT, ETA, RHO, CRR, torqueAt, roadSpeed, massFactor, topSpeed, launchAccel } from './vehicleConfig';
import { vehicleModel, vehicleLod, vehicleMid, seatedHuman, type SeatKind, type Dress, dressHuman, makeHat, headBone, addBackPrint } from './models';

export type VType = 'auto' | 'erick' | 'car' | 'bike' | 'bus' | 'truck' | 'police' | 'sport' | 'heli';

/** Suspension: natural frequency (Hz), damping ratio, body pitch / roll per m/s^2 of acceleration (rad), wheel travel (m). */
export interface Susp { f: number; z: number; pitch: number; roll: number; travel: number }

export interface Spec {
  name: string; maxSpeed: number; accel: number; brake: number; steer: number; wheelbase: number;
  radius: number; halfLen: number; mass: number; camDist: number; camHeight: number;
  /** tyre grip (1 = good road tyre on dry tarmac), share of the weight on the front axle,
   *  centre-of-gravity height / wheelbase (weight transfer), driven wheels, stability control strength */
  mu: number; front: number; cgh: number; drv: 'f' | 'r' | 'a'; esc: number;
  /** how much damage it takes before it catches fire */
  hp: number;
  susp?: Susp;
}
/* Real-world-ish numbers: accel = launch acceleration (m/s^2), brake = full braking (m/s^2, never more
   than the tyres can give), maxSpeed in m/s (x3.6 = km/h). */
export const SPECS: Record<VType, Spec> = {
  auto:   { name: 'Auto Rickshaw', maxSpeed: 16, accel: 2.8, brake: 6.5, steer: 0.62, wheelbase: 1.9, radius: 0.9, halfLen: 1.35, mass: 1, camDist: 6.5, camHeight: 2.8, mu: 0.8, front: 0.38, cgh: 0.3, drv: 'r', esc: 3, hp: 220 },
  erick:  { name: 'E-Rickshaw', maxSpeed: 9.5, accel: 1.9, brake: 5.5, steer: 0.6, wheelbase: 1.9, radius: 0.85, halfLen: 1.4, mass: 1, camDist: 6.5, camHeight: 2.8, mu: 0.75, front: 0.45, cgh: 0.32, drv: 'r', esc: 3, hp: 200 },
  car:    { name: 'Hatchback', maxSpeed: 44, accel: 4.6, brake: 9, steer: 0.58, wheelbase: 2.4, radius: 1.0, halfLen: 1.85, mass: 1.5, camDist: 7.5, camHeight: 2.9, mu: 0.95, front: 0.6, cgh: 0.22, drv: 'f', esc: 4, hp: 320 },
  bike:   { name: 'Motorbike', maxSpeed: 38, accel: 6, brake: 8.5, steer: 0.55, wheelbase: 1.3, radius: 0.55, halfLen: 1.0, mass: 0.6, camDist: 5.5, camHeight: 2.4, mu: 1.0, front: 0.48, cgh: 0.3, drv: 'r', esc: 10, hp: 170 },
  bus:    { name: 'City Bus', maxSpeed: 22, accel: 1.4, brake: 5, steer: 0.55, wheelbase: 6, radius: 1.45, halfLen: 5.6, mass: 6, camDist: 15, camHeight: 5.5, mu: 0.8, front: 0.38, cgh: 0.22, drv: 'r', esc: 6, hp: 650 },
  truck:  { name: 'Goods Truck', maxSpeed: 25, accel: 1.6, brake: 5.5, steer: 0.55, wheelbase: 4.2, radius: 1.3, halfLen: 3.6, mass: 4, camDist: 12, camHeight: 4.8, mu: 0.8, front: 0.45, cgh: 0.3, drv: 'r', esc: 6, hp: 600 },
  sport:  { name: 'Supercar', maxSpeed: 84, accel: 9, brake: 10.8, steer: 0.52, wheelbase: 2.7, radius: 1.0, halfLen: 2.2, mass: 1.6, camDist: 7.2, camHeight: 2.5, mu: 1.15, front: 0.43, cgh: 0.16, drv: 'r', esc: 2, hp: 360 },
  police: { name: 'Police Car', maxSpeed: 50, accel: 5.5, brake: 9.2, steer: 0.56, wheelbase: 2.5, radius: 1.0, halfLen: 2.0, mass: 1.6, camDist: 7.5, camHeight: 2.9, mu: 1.0, front: 0.55, cgh: 0.26, drv: 'a', esc: 5, hp: 400 },
  heli:   { name: 'Helicopter', maxSpeed: 72, accel: 4, brake: 4, steer: 0.5, wheelbase: 3, radius: 1.35, halfLen: 4.6, mass: 2.9, camDist: 19, camHeight: 6.5, mu: 0.6, front: 0.5, cgh: 0.3, drv: 'a', esc: 0, hp: 520 },
};

/* How each model drives now lives in vehicleConfig.ts (engine, gearbox, weight, tyres, suspension...). The Spec a
   vehicle carries is worked out from that config: top speed and launch acceleration come from its engine and
   gearing, not from hand-set numbers. SPECS above stays the fallback for size and for the helicopter. */
const specCache = new WeakMap<VehicleConfig, Spec>();
function specFrom(type: VType, c: VehicleConfig): Spec {
  const base = SPECS[type];
  if (type === 'heli') return base;
  let sp = specCache.get(c);
  if (sp) return sp;
  const two = c.cls === 'bike' || c.cls === 'scooter';
  sp = {
    ...base, name: c.name, maxSpeed: topSpeed(c).v, accel: launchAccel(c), brake: c.brake, steer: c.lock, wheelbase: c.wheelbase,
    radius: two ? base.radius : 0.56 * c.width, halfLen: c.length / 2, mass: c.kg / 1000, camDist: c.cam.dist, camHeight: c.cam.height,
    mu: c.tyres.mu, front: c.front, cgh: c.cgH / c.wheelbase, drv: c.drive, esc: c.esc, hp: c.hp,
    susp: { f: c.susp.f, z: c.susp.z, pitch: c.susp.pitch, roll: c.susp.roll, travel: c.susp.travel },
  };
  specCache.set(c, sp);
  return sp;
}
const DEFAULT_SUSP: Susp = { f: 1.4, z: 0.35, pitch: 0.0042, roll: 0.0085, travel: 0.1 };

let uidCount = 0;
/** Tyre grip, rolling drag and bumpiness on each surface. */
const SURF = {
  road: { mu: 1, roll: 1, drag: 0, bump: 0 },
  path: { mu: 0.9, roll: 1.4, drag: 0.15, bump: 0.15 },
  grass: { mu: 0.66, roll: 2.5, drag: 0.55, bump: 1.1 },
};

/* ---------------- lamps: soft additive glows (one sprite each, only drawn near the camera) ---------------- */
let glowTex: THREE.Texture | null = null;
function lampTex(): THREE.Texture {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.18, 'rgba(255,255,255,0.95)');
  gr.addColorStop(0.35, 'rgba(255,255,255,0.45)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(c); glowTex.colorSpace = THREE.SRGBColorSpace;
  return glowTex;
}
const lampMats = new Map<number, THREE.SpriteMaterial>();
function lampMat(color: number): THREE.SpriteMaterial {
  let m = lampMats.get(color);
  if (!m) { m = new THREE.SpriteMaterial({ map: lampTex(), color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, toneMapped: false }); lampMats.set(color, m); }
  return m;
}
interface Lamp { s: THREE.Sprite; kind: 'head' | 'tail' | 'rev' | 'ind'; side: number; front: boolean; broken: boolean; size: number }
interface Door { p: THREE.Object3D; key: string; side: number; fd: number; kind: 'swing' | 'scissor' | 'coach'; ang: number; vel: number; open: boolean; latched: boolean; loose: boolean; gone: boolean }
/** Loose parts (doors torn off) bouncing about the road. */
interface Debris { o: THREE.Object3D; vx: number; vy: number; vz: number; wx: number; wy: number; wz: number; t: number; rest: boolean }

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
        const red = beacon(beaconRed);
        const blue = beacon(beaconBlue);
        red.scale.set(1.14, 1.14, 1.1); blue.scale.set(1.14, 1.14, 1.1);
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

function riderModel(type: VType, brand?: number): THREE.Mesh {
  const b = new Builder();
  const shirt = brand ?? (type === 'police' ? 0xb8a27a : pick([0xe9e3d3, 0x3b5f8f, 0x8f3b3b, 0xd9c27a, 0x444444]));
  if (type === 'bike' && brand !== undefined) {   // delivery / bike-taxi rider: brand tee, helmet in the brand colour, dark visor
    b.box(0.5, 0.6, 0.45, shirt, -0.2, 1.25, 0);
    b.box(0.22, 0.55, 0.36, 0x2a2c33, -0.05, 0.98, 0);       // legs
    b.sphere(0.2, brand, -0.2, 1.75, 0, 10, 7);
    b.box(0.06, 0.13, 0.26, 0x15181c, -0.03, 1.72, 0);       // visor
    return b.mesh();
  }
  if (type === 'bike') driver(b, -0.2, 0.95, 0, shirt);
  else if (type === 'auto' || type === 'erick') driver(b, 0.75, 0.85, 0, shirt);
  else if (type === 'bus') driver(b, 4.9, 1.3, 0.6, shirt);
  else if (type === 'truck') driver(b, 2.7, 1.3, 0.5, shirt);
  else driver(b, 0.1, 0.75, 0.38, shirt);
  return b.mesh();
}

/** material of the shadow-only stand-ins (never seen by the camera: only its shape matters) */
let shadowProxyMat: THREE.MeshBasicMaterial | null = null;

/* ---- damage you can see: bullet holes, cracked / smashed glass, dents ---- */
const holeGeo = new THREE.CircleGeometry(0.03, 10);
// police beacons: one shape and two colours shared by every police car (a new shape per car = an upload stall on spawn)
const beaconGeo = new THREE.BoxGeometry(0.35, 0.14, 0.5);
const beaconRed = new THREE.MeshBasicMaterial({ color: 0xff2020 });
const beaconBlue = new THREE.MeshBasicMaterial({ color: 0x2050ff });
function beacon(mat: THREE.Material) { const m = new THREE.Mesh(beaconGeo, mat); m.userData.shared = true; return m; }
/** blood sprayed on the glass / door inside when the driver is shot */
const splatGeo = new THREE.PlaneGeometry(0.45, 0.45);
let splatMat: THREE.MeshStandardMaterial | null = null;
function bloodMat(): THREE.MeshStandardMaterial {
  if (splatMat) return splatMat;
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!;
  const blob = (x: number, y: number, r: number, a: number) => {
    const gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, `rgba(95,6,8,${a})`); gr.addColorStop(0.7, `rgba(120,10,12,${a * 0.85})`); gr.addColorStop(1, 'rgba(120,10,12,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
  };
  blob(64, 64, 26, 0.95);
  for (let i = 0; i < 26; i++) { const a = Math.random() * Math.PI * 2, d = 18 + Math.random() * 40; blob(64 + Math.cos(a) * d, 64 + Math.sin(a) * d, 2 + Math.random() * 7, 0.9); }
  for (let i = 0; i < 7; i++) { const x = 40 + Math.random() * 48; g.fillStyle = 'rgba(100,8,10,0.8)'; g.fillRect(x, 64, 2 + Math.random() * 2, 20 + Math.random() * 40); }   // runs
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  splatMat = new THREE.MeshStandardMaterial({ map: t, transparent: true, depthWrite: false, roughness: 0.35, polygonOffset: true, polygonOffsetFactor: -4, side: THREE.DoubleSide });
  return splatMat;
}
const holeMat = new THREE.MeshStandardMaterial({ color: 0x0b0b0b, roughness: 0.9, metalness: 0.2, polygonOffset: true, polygonOffsetFactor: -4 });
/* ---- liveries ---- */
const liveryBoxGeo = (() => {
  // insulated delivery bag (about 46 x 44 x 38 cm): soft rounded edges, a lid seam and a handle strap on top
  const g = new RoundedBoxGeometry(0.4, 0.44, 0.46, 3, 0.04);
  return g;
})();
const bagTrimGeo = (() => {
  const lid = new THREE.BoxGeometry(0.405, 0.012, 0.465); lid.translate(0, 0.16, 0);
  const strap = new THREE.BoxGeometry(0.05, 0.03, 0.24); strap.translate(0, 0.235, 0);
  return mergeGeometries([lid.toNonIndexed(), strap.toNonIndexed()])!;
})();
const bagTrimMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.7 });
const stickerGeo = new THREE.PlaneGeometry(0.62, 0.22);
const liveryMats = new Map<string, THREE.Material | THREE.Material[]>();
/* Brand marks, redrawn (not official artwork): brand colour, wordmark in the brand's style. */
const BRANDS: Record<string, { bg: string; fg: string }> = {
  zomato: { bg: '#e23744', fg: '#ffffff' },
  swiggy: { bg: '#fc8019', fg: '#ffffff' },
  rapido: { bg: '#f9c933', fg: '#111111' },
  ola: { bg: '#ffffff', fg: '#111111' },
  uber: { bg: '#000000', fg: '#ffffff' },
};
function fitFont(g: CanvasRenderingContext2D, text: string, style: string, size: number, room: number) {
  let fs = size;
  g.font = `${style} ${fs}px "Segoe UI", Arial, Helvetica, sans-serif`;
  while (g.measureText(text).width > room && fs > 8) { fs -= 2; g.font = `${style} ${fs}px "Segoe UI", Arial, Helvetica, sans-serif`; }
  return fs;
}
function brandCanvas(l: string, w: number, h: number): HTMLCanvasElement {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d')!;
  const b = BRANDS[l];
  g.fillStyle = b.bg; g.fillRect(0, 0, w, h);
  g.fillStyle = b.fg; g.textBaseline = 'middle'; g.textAlign = 'center';
  const cy = h * 0.52, m = Math.min(w, h);
  if (l === 'zomato') {
    fitFont(g, 'zomato', 'italic 900', m * 0.36, w * 0.86);
    g.fillText('zomato', w / 2, cy);
  } else if (l === 'swiggy') {
    // location-pin mark above / beside the wordmark
    const tall = h > w * 0.6, pr = m * (tall ? 0.17 : 0.3), px = tall ? w / 2 : h * 0.55, py = tall ? h * 0.33 : h * 0.45;
    g.beginPath(); g.arc(px, py, pr, Math.PI * 0.85, Math.PI * 2.15); g.lineTo(px, py + pr * 1.75); g.closePath(); g.fill();
    g.fillStyle = b.bg; g.beginPath(); g.arc(px, py - pr * 0.05, pr * 0.42, 0, Math.PI * 2); g.fill();
    g.fillRect(px - pr * 0.08, py - pr * 0.05, pr * 0.95, pr * 0.3);
    g.fillStyle = b.fg;
    if (tall) { fitFont(g, 'Swiggy', '800', m * 0.2, w * 0.8); g.fillText('Swiggy', w / 2, h * 0.75); }
    else { const room = w - h * 1.15; fitFont(g, 'Swiggy', '800', h * 0.5, room); g.fillText('Swiggy', h * 1.05 + room / 2, cy); }
  } else if (l === 'rapido') {
    fitFont(g, 'rapido', '900', m * 0.4, w * 0.84);
    g.fillText('rapido', w / 2, cy);
    g.fillRect(w * 0.18, h * 0.82, w * 0.64, Math.max(2, h * 0.035));
  } else if (l === 'ola') {
    // the 'o' as a thick ring, then 'la'
    const r = h * 0.27, x0 = w * 0.3;
    g.lineWidth = r * 0.5; g.strokeStyle = b.fg; g.beginPath(); g.arc(x0, cy, r * 0.75, 0, Math.PI * 2); g.stroke();
    g.textAlign = 'left'; fitFont(g, 'la', '700', h * 0.7, w * 0.4); g.fillText('la', x0 + r * 1.3, cy + h * 0.02);
  } else {
    fitFont(g, 'Uber', '500', m * 0.48, w * 0.8);
    g.fillText('Uber', w / 2, cy);
  }
  return cv;
}
function liveryTex(l: string, w: number, h: number) { const t = new THREE.CanvasTexture(brandCanvas(l, w, h)); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; }
function liveryBoxMat(l: string): THREE.Material {
  const k = 'box' + l; let m = liveryMats.get(k) as THREE.Material | undefined;
  if (!m) { m = new THREE.MeshStandardMaterial({ map: liveryTex(l, 512, 512), roughness: 0.55, metalness: 0.05 }); liveryMats.set(k, m); }
  return m;
}
function stickerMat(l: string): THREE.Material {
  const k = 'st' + l; let m = liveryMats.get(k) as THREE.Material | undefined;
  if (!m) { m = new THREE.MeshStandardMaterial({ map: liveryTex(l, 512, 182), roughness: 0.35, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }); liveryMats.set(k, m); }
  return m;
}
/** distant driver: head + shoulders, one small mesh (shirt colour from the uniform) */
const farDriverGeo = (() => {
  const torso = new THREE.BoxGeometry(0.26, 0.5, 0.4); torso.translate(0, 0.3, 0);
  const head = new THREE.SphereGeometry(0.11, 8, 6); head.translate(0.02, 0.68, 0);
  const g = mergeGeometries([torso.toNonIndexed(), head.toNonIndexed()])!;
  return g;
})();
const farMats = new Map<string, THREE.Material>();
function farDriverMat(d: Dress | null) {
  const k = d ?? 'plain'; let m = farMats.get(k);
  if (!m) farMats.set(k, m = new THREE.MeshStandardMaterial({ color: d === 'police' ? 0xb39a6c : d === 'zomato' ? 0xcb202d : d === 'swiggy' ? 0xfc8019 : d === 'rapido' ? 0xf5c518 : 0x2c2d33, roughness: 0.8 }));
  return m;
}
/** Bullet hole, blood and cracked glass samples, drawn once while the game loads (else the first shot stalls a frame). */
export function vehicleFxSamples(): THREE.Object3D[] {
  const out: THREE.Object3D[] = [new THREE.Mesh(holeGeo, holeMat), new THREE.Mesh(splatGeo, bloodMat()), new THREE.Mesh(splatGeo, crackedGlass()), new THREE.Mesh(farDriverGeo, farDriverMat(null))];
  for (const l of ['zomato', 'swiggy']) out.push(new THREE.Mesh(liveryBoxGeo, liveryBoxMat(l)));
  for (const l of ['ola', 'uber']) out.push(new THREE.Mesh(stickerGeo, stickerMat(l)));
  return out;
}
/** Dents waiting to be pressed in: a crash only queues them, a few milliseconds' worth is done per frame. */
interface DentJob { m: THREE.Mesh; lp: THREE.Vector3; ld: THREE.Vector3; R: number; dep: number; i: number }
const dentJobs: DentJob[] = [];
/** Work through queued dents for at most `ms` milliseconds (called once per frame). */
export function dentWork(ms = 2) {
  const end = performance.now() + ms;
  while (dentJobs.length && performance.now() < end) {
    const j = dentJobs[0];
    const pos = j.m.geometry.attributes.position as THREE.BufferAttribute;
    const stop = Math.min(pos.count, j.i + 4000);
    let moved = false;
    for (let i = j.i; i < stop; i++) {
      const dx = pos.getX(i) - j.lp.x, dy = pos.getY(i) - j.lp.y, dz = pos.getZ(i) - j.lp.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > j.R * j.R) continue;
      const f = 1 - Math.sqrt(d2) / j.R, push = j.dep * f * f * (0.75 + Math.random() * 0.5);
      pos.setXYZ(i, pos.getX(i) + j.ld.x * push, pos.getY(i) + j.ld.y * push - j.dep * 0.15 * f, pos.getZ(i) + j.ld.z * push);
      moved = true;
    }
    j.i = stop;
    if (moved) pos.needsUpdate = true;
    if (stop >= pos.count) { dentJobs.shift(); j.m.geometry.computeBoundingSphere(); }
  }
}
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
  /** pull over to the kerb and stop (police check, errand, pick-up); cleared to drive on */
  hold?: boolean; pull?: number;
  /** stop where it is, in its lane (waved down at a police picket) */
  stop?: boolean;
  /** steering out round a car parked at the kerb (metres towards the road's centre) */
  dodge?: number;
  /** stuck in a jam this long (s); creeping (bumper to bumper, ignoring cross traffic) breaks roundabout gridlock */
  stuckT?: number; creepT?: number; honkT?: number;
  /** stopped against something with the road clear: backs out after a while */
  unstickT?: number;
  /** this long well off its lane (physics drivers near the camera): then it takes up the nearest road */
  lostT?: number;
  /** swinging round (U-turn / turned the wrong way): which way the wheel is held, +1 right, -1 left */
  turnDir?: number;
  /** the road chosen for after the coming junction (so the driver can slow down and swing into it) */
  next?: GRef; nextLane?: number; turn?: number; turnSign?: number;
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
  /** police crew out on foot: nobody sits in it (no seated driver drawn) */
  crewOut = false;
  stuckT = 0; reverseT = 0;
  path: { x: number; z: number }[] = []; pathT = 0;
  lastImpact = 0;
  dead = false;
  realModel = false;
  hp = 100;
  get maxHp() { return this.spec.hp; }
  burnT = -1;      // >= 0: on fire, explodes at 4 s
  wrecked = false;
  /** Burnt-out shell: blacken every material once. */
  wreck() {
    this.wrecked = true; this.speed = 0; this.ai = null; this.marked = true;
    if (this.lights) this.lights.forEach((l) => (l.visible = false));
    this.lampList.forEach((l) => { l.broken = true; l.s.visible = false; });
    for (const d of this.doors) if (!d.gone) { if (Math.random() < 0.35) this.detachDoor(d, 2); else { d.loose = true; d.latched = false; d.vel = 3; } }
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

  /** AI car moved along its lane without the full physics (far from the camera); near ones really drive */
  kinematic = true;
  /** seconds stood still in traffic (not for a police check or an errand) */
  jamT = 0;
  /** the model file this car uses (its own handling, name, lamps, doors) */
  model = '';
  /** never cleared away by the traffic (the helicopter on its pad) */
  keep = false;
  userData: Record<string, unknown> = {};
  constructor(public type: VType, colour?: number) {
    this.cfg = vehicleConfig(type);
    this.spec = specFrom(type, this.cfg);
    this.hp = this.spec.hp;
    this.group.rotation.order = 'YXZ'; // yaw, then lean about the forward axis (bikes)
    const real = vehicleModel(type);
    const m = real ? { body: real, lights: undefined as THREE.Mesh[] | undefined } : model(type, colour);
    if (real && type === 'police') {
      const h = real.userData.height as number;
      const red = beacon(beaconRed);
      const blue = beacon(beaconBlue);
      red.position.set(-0.1, h - 0.1, 0.25); blue.position.set(-0.1, h - 0.1, -0.25); red.scale.setScalar(0.6); blue.scale.setScalar(0.6);
      m.lights = [red, blue];
    }
    this.realModel = !!real;
    this.drv = this.spec.drv;
    if (String(real?.userData.key ?? '').startsWith('lambo')) this.drv = 'a';
    if (type === 'heli') { this.flyY = 0; this.rpm = 0; }
    if (real) {
      real.userData.shared = true;   // geometry shared with every car of this model
      const flip = Math.abs((real.children[0]?.rotation.y ?? 0)) > 1;   // model turned round in its holder
      real.traverse((o) => { if (o.userData.wheel && o.userData.r) this.wheels.push({ m: o, front: o.userData.front !== flip, r: o.userData.r, sign: flip ? -1 : 1 }); });
    }
    this.group.add(m.body);
    if (real) {
      this.model = String(real.userData.file ?? '');
      this.cfg = vehicleConfig(type, this.model);
      this.spec = specFrom(type, this.cfg); this.hp = this.spec.hp; this.drv = this.cfg.drive;
      // wheel corners in the car's frame (suspension), doors, lamps
      this.group.updateMatrixWorld(true);
      const p = new THREE.Vector3();
      for (const w of this.wheels) {
        w.m.getWorldPosition(p);
        w.lx = p.x; w.lz = p.z; w.ci = (p.x > 0 ? 0 : 2) + (p.z > 0 ? 1 : 0); w.baseY = w.m.position.y;
      }
      real.traverse((o) => {
        const u = o.userData;
        if (u.door) this.doors.push({ p: o, key: u.door, side: u.side, fd: u.fd, kind: u.kind, ang: 0, vel: 0, open: false, latched: true, loose: false, gone: false });
        if (u.part) this.rotors.push({ o, axis: u.axis, tail: u.part === 'tail' });
        if (u.needle) this.needles.push({ o, key: u.needle, axis: new THREE.Vector3(...(u.axis as [number, number, number])).normalize(), q0: o.quaternion.clone(), table: u.table, a: Vehicle.dial(u.table, 0) });
        if (u.steer) this.steerWheel = { o, axis: new THREE.Vector3(...(u.axis as [number, number, number])).normalize(), q0: o.quaternion.clone() };
      });
      const lod = vehicleLod(real);
      if (lod && type !== 'heli' && real.children[0]) {
        this.full = real.children[0];
        this.lod = lod.clone();
        this.lod.visible = false; this.lod.userData.lod = true;
        real.add(this.lod);
        const mid = vehicleMid(real);
        if (mid) { this.mid = mid.clone(); this.mid.visible = false; this.mid.userData.lod = true; real.add(this.mid); }
        // the shadow: cast by one merged copy of the simple model (same outline, one draw) instead of the hundreds of
        // parts of the detailed body; the shadow pass used to cost as much as drawing every nearby car again
        this.shadowLod = lod.clone(); this.shadowLod.visible = false; this.shadowLod.userData.lod = true;
        // both faces: the simple body is an open shell (no floor pan), and a one-sided shell throws no shadow
        shadowProxyMat ??= new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, colorWrite: false, depthWrite: false });
        this.shadowLod.traverse((o) => { o.layers.set(SHADOW_ONLY_LAYER); const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.material = shadowProxyMat!; } });
        real.add(this.shadowLod);
        this.full.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = false; });
        this.mid?.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = false; });
      }
      const lamps = real.userData.lamps as { head: number[][]; tail: number[][] } | undefined;
      if (lamps) this.buildLamps(lamps);
    }
    this.lights = m.lights;
    if (m.lights) m.lights.forEach((l) => this.group.add(l));
    this.rider = riderModel(type);
    this.group.add(this.rider);
    this.rider.visible = false;
  }

  /** Drive like another model's config (tests, and vehicles whose model is chosen after they are made). */
  applyConfig(model: string) {
    this.model = model;
    this.cfg = vehicleConfig(this.type, model);
    this.spec = specFrom(this.type, this.cfg); this.hp = this.spec.hp; this.drv = this.cfg.drive;
    this.hlC = 0; this.hwC = 0;
  }
  get dirX() { return Math.cos(this.h); }
  get dirZ() { return Math.sin(this.h); }

  setDriver(d: Vehicle['driver']) {
    this.driver = d;
    if (d !== 'player' && this.seatPlayer) this.seatFilled = false;   // the player's figure doesn't stay behind
    const open = this.type === 'bike' || this.type === 'auto' || this.type === 'erick';
    this.rider.visible = !this.realModel && (d === 'ai' || d === 'police' || (d === 'player' && open));
  }

  /** Half length / half width of the real body (from the model, else the type's numbers): the solid collision box. */
  private hlC = 0; private hwC = 0;
  get halfL(): number {
    if (!this.hlC) { const L = this.group.children[0]?.userData.length as number | undefined; this.hlC = L ? L / 2 : this.spec.halfLen; }
    return this.hlC;
  }
  get halfW(): number {
    if (!this.hwC) { const W = this.group.children[0]?.userData.width as number | undefined; this.hwC = W ? W / 2 : this.spec.radius * 0.95; }
    return this.hwC;
  }
  /** where it was at the start of this frame's move (collision is checked along the way, so nothing is skipped) */
  private x0 = NaN; private z0 = NaN;

  /* ---------------- crash damage: strong cars, damage in clear stages ----------------
     10 hits do nothing visible to the engine, the next 3 light smoke, 3 more thick smoke, 4 more a small fire, the next
     hit blows it up. (Gunfire / explosions still use hp.) */
  crashes = 0;
  private crashAt = -9;
  static readonly CRASH = { smoke: 10, thick: 13, fire: 16, blast: 20 };
  /** 0 fine, 1 light smoke, 2 thick smoke, 3 small fire */
  get crashStage(): number {
    const C = Vehicle.CRASH, n = this.crashes;
    return n > C.fire ? 3 : n > C.thick ? 2 : n > C.smoke ? 1 : 0;
  }
  /** Count a real hit (a bump under ~13 km/h, or the same crash still scraping, doesn't count). True: it blows up now. */
  registerCrash(impact: number, now: number): boolean {
    if (this.wrecked || this.type === 'heli' || impact < 3.6 || now - this.crashAt < 0.6) return false;
    this.crashAt = now;
    this.crashes += impact > 18 ? 2 : 1;   // a huge smash counts double
    return this.crashes > Vehicle.CRASH.blast;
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
  /** landing speed waiting to be taken by the springs */
  landKick = 0;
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
      w.m.position.y = w.baseY!;   // the wheel stays on the road; the body sags towards it (see sync)
    }
  }
  /** Throw the vehicle (explosions, big crashes): upward speed, push, spin. */
  launch(vx: number, vy: number, vz: number, spin: number) {
    this.vx += vx; this.vz += vz; this.vy = Math.max(this.vy, vy);
    this.airborne = vy > 0.5 || this.airborne;
    this.wr += (Math.random() - 0.5) * spin * 2; this.wp += (Math.random() - 0.5) * spin; this.w += (Math.random() - 0.5) * spin * 0.6;
  }
  pitchVis = 0; rollVis = 0; slip = 0;
  private pitchV = 0; private rollV = 0;
  accLong = 0; accLat = 0;
  /** driven wheels of this car (the Lamborghini is four-wheel drive, the BMW and Mercedes rear-drive) */
  drv: 'f' | 'r' | 'a' = 'f';
  /** wheels spinning / locked / sliding right now (for smoke, sound) */
  wheelspin = false;
  /* ---- powertrain: engine (real revs, torque curve), gearbox (automatic shifting through the model's real ratios),
     clutch / torque converter at launch, engine braking, rev and speed limiters. vehicleConfig.ts has the numbers. ---- */
  cfg: VehicleConfig;
  /** gear (-1 reverse, 1..n), engine speed 0..1 of the redline (sound), real engine speed (rpm) */
  gear = 1; engRpm = 0.13; engineRpm = 800; shiftT = 0; shifts = 0; throttleNow = 0;
  /** scooter CVT ratio right now */
  private cvtRatio = 0;
  /** the shift going on: drive is cut / eased while the clutch or the converter hands over */
  private shiftCut = 0;
  get gearCount() { return this.cfg.box.ratios.length; }
  /** road speed at the redline in gear i (m/s) */
  gearTop(i: number) { return roadSpeed(this.cfg, this.cfg.engine.redline, Math.max(1, Math.min(i, this.gearCount))); }
  /** Drive force at the wheels (per unit mass, m/s^2, + forward) from the engine for one sub-step, and the engine's
   *  own braking when you lift off (per unit mass, >= 0, against the motion). Sets gear, revs and the sound values. */
  private powertrain(h: number, throttle: number, vF: number, reverse: boolean): { drive: number; engBrake: number } {
    const c = this.cfg, e = c.engine, b = c.box, N = b.ratios.length;
    this.throttleNow += (throttle - this.throttleNow) * Math.min(1, h * 10);
    this.shiftT = Math.max(0, this.shiftT - h);
    if (reverse) { if (this.gear !== -1) { this.gear = -1; this.shiftT = b.shift; } }
    else if (this.gear < 1) { this.gear = 1; this.shiftT = b.shift * 0.6; }
    const toRpm = 30 / Math.PI / c.tyres.r * b.final;     // wheel speed (m/s) -> engine rpm per unit ratio
    const wheel = Math.abs(vF) * toRpm;
    const forceIn = (g: number, rpm: number) => torqueAt(e, rpm) * b.ratios[g - 1];
    // ---- automatic shifting (every gearbox shifts itself: player, AI and police alike)
    if (this.gear > 0 && b.kind !== 'single' && b.kind !== 'cvt' && this.shiftT <= 0) {
      const g = this.gear, rpm = wheel * b.ratios[g - 1], full = throttle > 0.7;
      // full throttle: up when the next gear pulls harder (or at the limiter); part throttle: up early, quiet
      const upPart = e.idle + (Math.max(e.nmTo, e.kwRpm * 0.55) - e.idle) * (0.3 + 0.7 * throttle);
      let up = false, down = false;
      if (g < N) {
        const rUp = wheel * b.ratios[g];
        up = rpm >= e.redline * 0.97 || (full ? rpm > e.kwRpm * 0.85 && forceIn(g + 1, rUp) >= forceIn(g, rpm) * 0.995 : rpm > upPart && rUp > e.idle * 1.35);
      }
      if (!up && g > 1) {
        const rDn = wheel * b.ratios[g - 2];
        // revs falling away, or a kickdown (foot down and the lower gear pulls clearly harder)
        down = rDn < e.redline * 0.86 && (rpm < e.idle * 1.3 || (throttle > 0.3 && rpm < upPart * 0.55) || (full && forceIn(g - 1, rDn) > forceIn(g, rpm) * 1.18));
      }
      if (up) { this.gear++; this.shiftT = b.shift; this.shiftCut = b.shift; this.shifts++; }
      else if (down) { this.gear--; this.shiftT = b.shift * 0.6; this.shiftCut = b.shift * 0.6; this.shifts++; }
    }
    // ---- ratio and the revs the wheels would give through it
    let ratio: number;
    if (this.gear < 0) ratio = b.reverse || b.ratios[0];
    else if (b.kind === 'cvt') {
      // a CVT holds the engine near its best revs for the throttle and changes the ratio instead
      const want = throttle > 0.05 ? b.launch + (e.kwRpm - b.launch) * throttle : e.idle * 1.2;
      const r = wheel > 1 ? want / wheel : b.ratios[0];
      this.cvtRatio = clamp(r, b.ratios[N - 1], b.ratios[0]);
      ratio = this.cvtRatio;
    } else ratio = b.ratios[this.gear - 1];
    const coupled = wheel * ratio;
    // ---- clutch / torque converter: pulling away the engine revs above the wheels; automatics multiply torque
    let rpm = coupled, mult = 1;
    const launchRpm = b.kind === 'single' ? 0 : e.idle + (b.launch - e.idle) * Math.max(0, throttle);
    if (throttle > 0.02 && coupled < launchRpm && (Math.abs(this.gear) === 1 || b.kind === 'cvt')) {
      rpm = launchRpm;
      if (b.stall > 1) mult = 1 + (b.stall - 1) * (1 - coupled / launchRpm);
    }
    if (rpm < e.idle && b.kind !== 'single') rpm = e.idle;   // clutch in / converter slipping: the engine idles
    // revs follow: tied to the wheels when coupled, free (and quicker for a light engine) when slipping / shifting
    const free = rpm !== coupled || this.shiftT > 0;
    this.engineRpm += (rpm - this.engineRpm) * Math.min(1, h * (free ? 9 / e.inertia : 40));
    if (throttle > 0.05 && free && this.shiftT <= 0) this.engineRpm = Math.max(this.engineRpm, Math.min(rpm, this.engineRpm + h * 9000 / e.inertia));
    this.engRpm = clamp(this.engineRpm / e.redline, 0, 1.04);
    // ---- torque: throttle x curve x 1.5 power; cut while the gear changes; the rev limiter bounces off the redline
    this.shiftCut = Math.max(0, this.shiftCut - h);
    const cut = this.shiftCut > 0 ? (b.kind === 'auto' ? 0.35 : b.kind === 'dct' ? 0.55 : 0.08) : 1;
    let T = throttle > 0 ? throttle * torqueAt(e, this.engineRpm) * POWER_MULT * mult * cut : 0;
    if (this.engineRpm >= e.redline) T *= Math.max(0, 1 - (this.engineRpm - e.redline) / (e.redline * 0.02));
    if (b.limit && this.gear > 0 && vF > b.limit) T *= Math.max(0, 1 - (vF - b.limit) * 1.5);
    // reverse: about 30 km/h at most (buses and lorries much less), like the real gear + limiter
    // bikes and scooters have no reverse gear: the rider paddles back with the feet (walking pace)
    const revMax = c.cls === 'bike' || c.cls === 'scooter' ? 1.5 : c.cls === 'bus' || c.cls === 'truck' ? 5 : c.cls === 'auto' || c.cls === 'erick' ? 4.5 : 8.5;
    if (this.gear < 0 && -vF > revMax) T *= Math.max(0, 1 - (-vF - revMax) * 1.5);
    T *= (1 - 0.15 * this.flatCount) * (1 - 0.5 * this.engineDmg);
    const toForce = (ratio * b.final * ETA) / c.tyres.r / c.kg / massFactor(c, this.gear);
    const drive = T * toForce * (this.gear < 0 ? -1 : 1);
    // engine braking: lifting off in gear, the engine drags the car down (more at high revs, in low gears)
    const engBrake = throttle < 0.05 && coupled > e.idle * 1.1 && this.shiftT <= 0
      ? e.brakeK * e.nm * (this.engineRpm / e.redline) * (ratio * b.final * ETA) / c.tyres.r / c.kg : 0;
    return { drive, engBrake };
  }
  /**
   * Held drift (player's car, after a handbrake flick or a power slide): the car slides with its nose at an angle
   * to where it is going. Steering into the slide widens the angle, opposite lock narrows it and drives out,
   * throttle keeps the speed up, lifting or braking scrubs it off. The path bends towards the nose, so a drift
   * carries the car round a corner. Returns false when the car is not drifting (normal tyre model runs).
   */
  private driftStep(dt: number, throttle: number, brake: number, steer: number, handbrake: boolean): boolean {
    if (this.driver !== 'player' || this.type === 'bike' || this.type === 'heli' || handbrake || this.flipped || this.driftT <= 0) return false;
    const s = this.spec, g = 9.8;
    let sp = Math.hypot(this.vx, this.vz);
    if (sp < 5) { this.driftT = 0; return false; }
    let phi = Math.atan2(this.vz, this.vx);
    let beta = angleDiff(this.h, phi);   // velocity direction minus heading
    // just after a handbrake flick a small angle is enough to start; later a straightened car leaves the drift
    if (Math.abs(beta) > 1.9) { this.driftT = 0; return false; }
    if (Math.abs(beta) < 0.1) { if (this.driftT < 1.0) this.driftT = 0; return false; }   // a fresh flick: let the slide build
    const surf = this.surface === 'grass' ? SURF.grass : this.surface === 'path' ? SURF.path : SURF.road;
    const grip = s.mu * surf.mu;
    const N = 4, h = dt / N;
    for (let k = 0; k < N; k++) {
      phi = Math.atan2(this.vz, this.vx);
      beta = angleDiff(this.h, phi);
      const sg = Math.sign(beta);
      const u = -clamp(steer, -1, 1) * sg;                    // + into the slide, - opposite lock
      // steering into the slide holds up to ~34 degrees; hands off or opposite lock straightens the car up
      // (keyboard players let go of the keys and expect the car to come straight)
      const bT = sg * clamp(0.6 * u, 0, 0.6) * (throttle > 0.3 ? 1 : 0.35) * (brake > 0.3 ? 0.3 : 1);
      if (Math.abs(beta) < 0.07) { this.driftT = 0; this.w *= 0.3; break; }   // straight again: back to normal grip, no swing back
      // the tyres drag the path round towards the nose
      const pathRate = -1.55 * grip * Math.sin(beta) * Math.min(1, sp / 8);
      // nose follows the wanted angle to the path
      const hT = phi - bT;
      const wWant = pathRate + angleDiff(this.h, hT) * 4.5;
      this.w += (wWant - this.w) * Math.min(1, h * 9);
      // speed: throttle pushes, a sideways tyre scrubs, brakes slow
      const push = throttle * s.accel * 0.6 * Math.max(0, 1 - (sp / s.maxSpeed) ** 2);
      const scrub = g * grip * 0.2 * Math.abs(Math.sin(beta)) + 0.00038 * sp * sp + (throttle === 0 ? 0.8 : 0) + brake * s.brake * 0.55 + surf.drag;
      sp = Math.max(0, sp + (push - scrub) * h);
      phi += pathRate * h;
      this.vx = Math.cos(phi) * sp; this.vz = Math.sin(phi) * sp;
      this.h += this.w * h;
      this.x += this.vx * h; this.z += this.vz * h;
      this.accLat += (sp * pathRate - this.accLat) * Math.min(1, h * 8);
      this.accLong += (push - scrub - this.accLong) * Math.min(1, h * 9);
    }
    // wheels point down the road (opposite lock), held drift keeps the rear tyres smoking
    const fx = Math.cos(this.h), fz = Math.sin(this.h);
    const vF = this.vx * fx + this.vz * fz, vL = -this.vx * fz + this.vz * fx;
    this.steerVis += (clamp(Math.atan2(vL, Math.max(vF, 1)), -s.steer, s.steer) - this.steerVis) * Math.min(1, dt * 8);
    this.speed = vF;
    this.slip += (1 - this.slip) * Math.min(1, dt * 6);
    this.wheelspin = throttle > 0.5;
    this.braking = brake > 0; this.reversing = false;
    // stays in drift while there is an angle and the throttle is in (or it is still sliding wide)
    if (this.driftT > 0 && Math.abs(beta) > 0.15 && throttle > 0.3 && brake < 0.3 && -steer * Math.sign(beta) > 0.3) this.driftT = Math.max(this.driftT, 0.4);
    this.driftT = Math.max(0, this.driftT - dt);
    return true;
  }

  /** unique id (tyre marks join up per tyre) */
  readonly uid = ++uidCount;
  /** Where each tyre touches the ground (world x, z), front or rear. */
  wheelSpots(): { x: number; z: number; front: boolean }[] {
    const c = Math.cos(this.h), sn = Math.sin(this.h);
    const ws = this.wheels.filter((w) => w.lx !== undefined);
    const list = ws.length >= 3 ? ws.map((w) => ({ lx: w.lx!, lz: w.lz! }))
      : [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([f, sd]) => ({ lx: f * this.spec.halfLen * 0.68, lz: sd * 0.78 }));
    return list.map((w) => ({ x: this.x + w.lx * c - w.lz * sn, z: this.z + w.lx * sn + w.lz * c, front: w.lx > 0 }));
  }
  /** road / path / grass under the car, and a jolt when it crosses a kerb */
  surface: 'road' | 'path' | 'grass' = 'road';
  kerbKick = 0;
  /** seconds of drift mode left (stability control off) */
  driftT = 0;
  /** seconds left with the driving assist off (just after a crash, so the hit can spin the car) */
  assistOff = 0;
  get mass() { return this.spec.mass; }
  /** Moment of inertia factor for spin from off-centre hits. */
  get inertia() { const s = this.spec; return (s.halfLen * s.halfLen) / 3 + 0.4; }

  /* ---------------- driving model ----------------
     Four tyres, each with its own load: weight moves to the nose under braking, to the tail under power, and to the
     outside wheels in a turn (shared between the axles by the roll stiffness: more at the front = more understeer).
     A tyre's grip rises with its load but less than in proportion, so a car leaning on its outside wheels has less
     grip in total. Each tyre pushes sideways from its own slip angle (rises, peaks ~8 degrees, falls a little once
     it slides) and has only so much grip to share between that and driving / braking (friction circle).
     The engine's torque (powertrain) goes through the differential: an open diff gives both wheels the same torque
     (one spinning wheel robs the other), a limited-slip diff sends more to the wheel with grip, four-wheel drive
     splits it between the axles towards the one with the weight. ABS keeps each braked wheel just short of locking.
     Fixed small sub-steps (at most 1/240 s) keep it the same at any frame rate. */
  drive(dt: number, throttle: number, brake: number, steer: number, handbrake: boolean, world: World, hold = false): number {
    const s = this.spec, c = this.cfg;
    this.x0 = this.x; this.z0 = this.z;
    if (this.airborne) {   // no grip in the air: keep momentum, spin freely
      this.x += this.vx * dt; this.z += this.vz * dt;
      this.h += this.w * dt; this.w *= 1 - 0.3 * dt;
      this.steerVis += (clamp(steer, -1, 1) * s.steer - this.steerVis) * Math.min(1, dt * 5);
      this.powertrain(dt, throttle, this.speed, false);
      return this.collideWorld(world, dt);
    }
    if (this.flipped) { throttle = 0; brake = 1; steer = 0; handbrake = true; }
    if (this.type === 'bike' && handbrake) { brake = Math.max(brake, 0.7); throttle = 0; handbrake = false; hold = true; }   // a bike's handbrake is just the back brake
    if (this.driftStep(dt, throttle, brake, steer, handbrake)) { this.powertrain(dt, throttle, this.speed, false); return this.collideWorld(world, dt); }
    const g = 9.8, nFlat = this.flatCount;
    const L = s.wheelbase, b = L * s.front, a = L - b;          // CG to front axle (a), to rear axle (b)
    const T2 = c.track / 2, cgH = c.cgH;
    // what the tyres are on: grass and dirt give much less grip and drag at the wheels; kerbs jolt the body
    const moving = Math.hypot(this.vx, this.vz) > 0.3;
    if (moving && world.surfaceAt && (this.driver === 'player' || this.driver === null || Vehicle.near(this))) {
      const sf = world.surfaceAt(this.x, this.z, this.y);
      if ((sf === 'road') !== (this.surface === 'road')) this.kerbKick = Math.min(1, Math.hypot(this.vx, this.vz) / 12);   // over the kerb
      this.surface = sf;
    } else if (!moving) this.surface = this.surface || 'road';
    const surf = this.surface === 'grass' ? SURF.grass : this.surface === 'path' ? SURF.path : SURF.road;
    const mu = s.mu * surf.mu;
    // drift mode: a pull on the handbrake (or a big power slide) switches the stability control off for a while,
    // so the slide can be held with throttle and opposite lock
    if (handbrake && Math.hypot(this.vx, this.vz) > 4) this.driftT = 0.9;
    else this.driftT = Math.max(0, this.driftT - dt);
    const escK = this.driver === 'player' ? (this.driftT > 0 ? 0.08 : 1) : 1;
    // driving assist (everyone at the wheel: player, police and traffic drive the same car): the tyres hold a clean
    // line like a well-sorted road car. Full throttle mid-corner no longer spins a rear-drive car or ploughs a 4x4
    // straight on; slides come from the handbrake. Off for a moment after a crash so hits still spin the car.
    const assist = !!this.driver && !handbrake && this.driftT <= 0 && !this.flipped && this.assistOff <= 0;
    this.assistOff = Math.max(0, this.assistOff - dt);
    let fx = Math.cos(this.h), fz = Math.sin(this.h);
    let vF = this.vx * fx + this.vz * fz, vL = this.vx * -fz + this.vz * fx;
    let sp = Math.abs(vF);
    // ---- steering: the wheel turns at a human rate; at speed the lock is held near the tyres' best
    // slip angle (full lock = most grip, not a plough). Hands off: the wheels follow the direction of travel.
    const lock = handbrake ? s.steer : Math.min(s.steer, (L * mu * g) / Math.max(1, sp * sp) + 0.12);
    let want = clamp(steer, -1, 1) * lock;
    if (steer === 0 && vF > 5 && !handbrake) want = clamp(Math.atan2(vL + this.w * a, vF), -lock, lock) * 0.75;
    const rate = (steer === 0 ? 3.2 : 2.4) / (1 + sp / 30) * (c.cls === 'bus' || c.cls === 'truck' ? 0.7 : 1);
    this.steerVis += clamp(want - this.steerVis, -rate * dt, rate * dt);
    const del = this.steerVis;
    // Ackermann: the inside front wheel turns more than the outside one (both point round the same centre)
    const tanD = Math.tan(del), ack = (side: number) => (Math.abs(tanD) < 1e-4 ? del : Math.atan(L / (L / tanD - side * T2)));
    const delL = ack(-1), delR = ack(1);   // left wheel (-lateral), right wheel (+lateral)
    const pac = (al: number, B: number) => Math.sin(1.45 * Math.atan(B * al));
    // traction control (most road cars): no wheelspin, just less push (off in drift mode: the rear spins up)
    const tc = c.esc >= 3 && !(this.driver === 'player' && this.driftT > 0);
    const iz = c.cls === 'bus' || c.cls === 'truck' ? 1.25 : 1;
    const reverseWanted = brake > 0 && !hold && vF < 0.5 && throttle === 0;
    // wheels: [lx (forward of CG), ly (lateral), front?, side, flat]
    const W = Vehicle.wheelBuf;
    W[0].lx = a; W[0].ly = -T2; W[1].lx = a; W[1].ly = T2; W[2].lx = -b; W[2].ly = -T2; W[3].lx = -b; W[3].ly = T2;
    // the player's (and police) cars: steps of at most 1/240 s; ordinary traffic cruising calmly: 1/120 s is plenty
    const stepRate = this.driver === 'ai' && !this.panicT ? 120 : 240;
    const n = Math.min(12, Math.max(1, Math.ceil(dt * stepRate))), h = dt / n;
    let spin = false, slide = 0, aySum = 0;
    const capStatic = [g * s.front / 2, g * s.front / 2, g * (1 - s.front) / 2, g * (1 - s.front) / 2];
    for (let k = 0; k < n; k++) {
      fx = Math.cos(this.h); fz = Math.sin(this.h);
      vF = this.vx * fx + this.vz * fz; vL = this.vx * -fz + this.vz * fx;
      sp = Math.abs(vF);
      const sg = vF >= 0 ? 1 : -1;
      // ---- loads (per unit mass): weight transfer front/rear and side to side (lagged a little, like the springs)
      const trL = clamp(this.accLong * cgH / L, -g * 0.35, g * 0.35);
      const trT = clamp(this.accLat * cgH / Math.max(T2 * 2, 0.6), -g * 0.45, g * 0.45) * (T2 > 0 ? 1 : 0);
      const Nf = Math.max(0.12 * g, g * s.front - trL), Nr = Math.max(0.12 * g, g * (1 - s.front) + trL);
      const rf = c.susp.rollFront;
      // accLat > 0 = turning towards +lateral: weight goes to the -lateral (outside) wheels
      W[0].N = Math.max(0.02 * g, Nf / 2 + trT * rf); W[1].N = Math.max(0.02 * g, Nf / 2 - trT * rf);
      W[2].N = Math.max(0.02 * g, Nr / 2 + trT * (1 - rf)); W[3].N = Math.max(0.02 * g, Nr / 2 - trT * (1 - rf));
      for (let i = 0; i < 4; i++) {
        const w = W[i];
        // load sensitivity: grip per unit load falls as the load rises
        const lsK = clamp(1 - 0.12 * (w.N / capStatic[i] - 1), 0.78, 1.12);
        w.cap = mu * w.N * lsK * (this.flat[i] ? 0.55 : 1) * (i >= 2 ? 1.04 : 1);
      }
      // ---- engine through the gearbox to the driven axles
      const pt = this.powertrain(h, reverseWanted ? brake : throttle, vF, reverseWanted || (vF < -0.5 && throttle === 0));
      const Fd = pt.drive;
      const df = c.drive === 'f' ? 1 : c.drive === 'r' ? 0 : clamp(c.awdFront * 0.6 + 0.4 * Nf / (Nf + Nr), 0.2, 0.7);
      // ---- brakes: pedal (and the gas pedal when rolling the wrong way), engine braking on the driven wheels
      let Fb = 0;
      if (brake > 0 && vF > 0.5) Fb += brake * c.brake;
      if (throttle > 0 && vF < -0.5) Fb += throttle * c.brake;
      if (hold && brake > 0) Fb += brake * c.brake;
      Fb = Math.min(Fb, sp / h + 0.5);
      for (let i = 0; i < 4; i++) {
        const w = W[i], front = i < 2;
        // drive torque of this wheel: axle share, then the differential
        const axleF = Fd * (front ? df : 1 - df);
        w.Fx = axleF / 2;
        w.brk = Fb * (front ? c.brakeFront : 1 - c.brakeFront) / 2 + (pt.engBrake * (front ? df : 1 - df)) / 2;
      }
      for (const [i, j] of [[0, 1], [2, 3]]) {
        const A = W[i], B = W[j], F = A.Fx + B.Fx;
        if (F === 0) continue;
        const capA = A.cap * (tc ? 0.97 : 1), capB = B.cap * (tc ? 0.97 : 1);
        const lo = Math.min(capA, capB), hi = Math.max(capA, capB), half = Math.abs(F) / 2, sgn = Math.sign(F);
        let fA: number, fB: number;
        if (c.diff === 'open' && T2 > 0) {
          // open diff: same torque both sides. With traction control the spinning side is braked, so the other wheel
          // can still push; without, the wheel with less grip spins and the other gets no more than it
          if (tc) { fA = Math.min(half, capA); fB = Math.min(half, capB); }
          else if (half > lo) { fA = fB = lo * 0.9; spin = true; }
          else fA = fB = half;
        }
        else if (c.diff === 'lsd' && T2 > 0) {
          const weak = Math.min(half, lo), strong = Math.min(Math.abs(F) - weak, hi, weak * 2.5 + 0.5);
          if (capA <= capB) { fA = weak; fB = strong; } else { fB = weak; fA = strong; }
        } else { fA = Math.min(half, capA * 1.2); fB = Math.min(half, capB * 1.2); }
        A.Fx = sgn * fA; B.Fx = sgn * fB;
      }
      // ---- each tyre: force in its own frame, then on the body
      let Fx = 0, Fy = 0, Mz = 0, slideK = 0;
      for (let i = 0; i < 4; i++) {
        const w = W[i], front = i < 2;
        const d = front ? (i === 0 ? delL : delR) : 0, cd = Math.cos(d), sd = Math.sin(d);
        const vFi = vF - this.w * w.ly, vLi = vL + this.w * w.lx;
        const vu = vFi * cd + vLi * sd, vn = -vFi * sd + vLi * cd;
        const su = vu >= 0 ? 1 : -1;
        // driving force, and the brake (never more than stops the wheel), all within this tyre's grip
        let Fu = w.Fx;
        const brk = Math.min(w.brk, Math.abs(vu) / h);
        Fu -= su * brk;
        let Fn: number;
        const locked = (handbrake && !front && sp > 0.5) || (!c.abs && Math.abs(Fu) > w.cap * 1.02 && brk > 0);
        if (locked) {
          // a locked wheel just slides: friction straight against its motion
          const m = Math.hypot(vu, vn) || 1, kin = w.cap * (handbrake ? 0.5 : 0.8);
          Fu = -vu / m * kin; Fn = -vn / m * kin;
          if (Math.abs(Fu) * h > Math.abs(vu)) Fu = -vu / h;
          slideK = Math.max(slideK, 1);
        } else {
          if (Math.abs(Fu) > w.cap) {
            // more torque than grip: wheelspin (traction control trims the power instead), ABS: brake held at the limit
            const lim = tc || brk > 0 ? w.cap * 0.97 : w.cap * 0.85;
            if (!tc && brk === 0) spin = true;
            Fu = Math.sign(Fu) * lim;
          }
          const den = Math.max(Math.abs(vu), 2);
          const al = Math.atan2(vn, den);
          Fn = -w.cap * pac(al, c.tyres.B) * Math.sqrt(Math.max(0.05, 1 - (Fu / w.cap) ** 2));
          slideK = Math.max(slideK, Math.abs(al) * (front ? 0.5 : 1));
          // tyre scrub: a tyre pushed sideways loses a little speed as heat
          Fu -= su * Math.abs(Fn * Math.sin(al)) * 0.25;
        }
        const bx = Fu * cd - Fn * sd, by = Fu * sd + Fn * cd;
        Fx += bx; Fy += by;
        Mz += w.lx * by - w.ly * bx;
      }
      // rolling resistance (much more on grass), air drag, gravity along the road (flyover ramps)
      let Fres = CRR * g * surf.roll + surf.drag * Math.min(1, sp / 8) + (0.5 * RHO * c.cdA * vF * vF) / c.kg;
      Fres = -sg * Math.min(Fres, sp / h);
      const Fgrade = -g * Math.sin(this.groundPitch);
      const ax = Fx + Fres + Fgrade, ay = Fy;
      let yawAcc = Mz / (a * b * iz);
      if (this.align) yawAcc += this.align * 6 * Math.min(1, sp / 10) * sg;            // bent steering pulls
      if (nFlat) yawAcc += Math.sin(this.x * 0.9 + this.z * 0.7) * 0.15 * nFlat * Math.min(1, sp / 12) * sg;   // a flat tyre shimmies
      this.vx += (ax * fx - ay * fz) * h; this.vz += (ax * fz + ay * fx) * h;
      this.w += yawAcc * h;
      // handbrake turn (player): steering with the handbrake pulled swings the tail round quickly, ~90 degrees
      // from town speeds, like a stunt driver's J-turn into a side street
      if (handbrake && this.driver === 'player' && sp > 3 && steer !== 0 && this.type !== 'bike') {
        const wT = clamp(steer, -1, 1) * 2.7 * Math.min(1, sp / 10) * sg;
        this.w += (wT - this.w) * Math.min(1, h * 4.5);
      }
      // stability control: no more yaw than the grip can hold (the handbrake turns it off)
      if (!handbrake && sp > 3) {
        const esc = c.esc * escK;
        const wLim = (mu * g * 1.12) / sp;
        if (Math.abs(this.w) > wLim) this.w -= (this.w - Math.sign(this.w) * wLim) * Math.min(1, h * esc);
        // ...and it catches a slide: turns the nose back towards where the car is going
        const beta = Math.atan2(vL, Math.max(sp, 1));
        if (Math.abs(beta) > 0.12 && vF > 0) this.w += (beta - Math.sign(beta) * 0.12) * esc * 0.8 * h;
      }
      if (assist && sp > 0.5) {
        // yaw follows the steering (a clean arc), limited by what the tyres can hold at this speed
        const wK = (vF * Math.tan(del)) / L, wMax = (mu * g * 1.02) / Math.max(sp, 1.5);
        this.w += (clamp(wK, -wMax, wMax) - this.w) * Math.min(1, h * 7);
        this.w = clamp(this.w, -wMax * 1.06, wMax * 1.06);   // never more cornering than the tyres can give
        // and the sideways slide is damped towards that arc (less on grass and dirt)
        const cx = Math.cos(this.h), cz = Math.sin(this.h);
        const f2 = this.vx * cx + this.vz * cz, l2 = -this.vx * cz + this.vz * cx;
        const lT = this.w * b, nl = l2 + (lT - l2) * Math.min(1, h * 10 * surf.mu);
        this.vx = cx * f2 - cz * nl; this.vz = cz * f2 + cx * nl;
      }
      // grass and dirt are bumpy: the car wanders a little at speed
      if (surf.bump > 0 && sp > 4) this.w += Math.sin(this.x * 1.7 + this.z * 2.3 + k) * surf.bump * Math.min(1, sp / 20) * h;
      this.h += this.w * h;
      this.x += this.vx * h; this.z += this.vz * h;
      this.accLong += (ax - this.accLong) * Math.min(1, h * 9);
      aySum += assist ? this.w * vF : ay;
      slide = Math.max(slide, slideK);
    }
    // walking pace: plain rolling geometry (no tyre maths at a standstill)
    fx = Math.cos(this.h); fz = Math.sin(this.h);
    vF = this.vx * fx + this.vz * fz; vL = this.vx * -fz + this.vz * fx;
    sp = Math.abs(vF);
    if (sp < 3 && !handbrake) {
      const k = clamp((sp - 1) / 2, 0, 1), wk = (vF / L) * Math.tan(this.steerVis);
      this.w = wk + (this.w - wk) * k;
      vL = wk * b + (vL - wk * b) * k;
      if (sp < 0.05 && throttle === 0 && (brake === 0 || hold)) { vF = 0; vL *= 0.5; }
      if (hold && brake > 0 && sp < 0.6) { vF = 0; vL = 0; this.w = 0; }
      this.vx = fx * vF - fz * vL; this.vz = fz * vF + fx * vL;
    }
    if (world.inWater(this.x, this.z) && this.y < 0.5) { this.vx *= 1 - 2.5 * dt; this.vz *= 1 - 2.5 * dt; }
    this.speed = vF;
    this.braking = (brake > 0 && vF > 0.4) || (throttle > 0 && vF < -0.4) || (hold && brake > 0 && !!this.driver);
    this.reversing = this.gear < 0 && vF < -0.3;
    this.hbLock = handbrake && sp > 0.5;
    this.wheelspin = spin && sp > 1;
    const sliding = (slide > 0.2 && sp > 5) || (handbrake && sp > 4) || this.wheelspin ? 1 : 0;
    this.slip += clamp(sliding - this.slip, -dt * 4, dt * 6);
    this.accLat += (aySum / n - this.accLat) * Math.min(1, dt * 8);
    return this.collideWorld(world, dt);
  }
  /** scratch per-wheel state for drive() (one car at a time) */
  private static wheelBuf = [0, 1, 2, 3].map(() => ({ lx: 0, ly: 0, N: 0, cap: 0, Fx: 0, brk: 0 }));
  /** set by the game each frame: within this distance of the camera, AI cars run full physics */
  static nearR = 160;
  static near(v: Vehicle) { return Math.abs(v.x - Vehicle.cam.x) < Vehicle.nearR && Math.abs(v.z - Vehicle.cam.z) < Vehicle.nearR; }

  /** AI cars move on rails; keep their velocity, yaw rate and wheel angle in sync so crashes with them are physical and they lean in turns. */
  private kinH: number | undefined;
  setKinematic(vxNew: number, vzNew: number, dt: number) {
    const sp = Math.hypot(vxNew, vzNew), idt = 1 / Math.max(dt, 1e-3);
    const w = this.kinH === undefined ? 0 : angleDiff(this.kinH, this.h) * idt;
    this.kinH = this.h;
    this.accLong += ((sp - Math.hypot(this.vx, this.vz)) * idt - this.accLong) * Math.min(1, dt * 4);
    this.accLat += (clamp(sp * w, -9, 9) - this.accLat) * Math.min(1, dt * 5);
    this.vx = vxNew; this.vz = vzNew; this.w = w;
    this.steerVis += (clamp(Math.atan((w * this.spec.wheelbase) / Math.max(sp, 1.5)), -this.spec.steer, this.spec.steer) - this.steerVis) * Math.min(1, dt * 6);
  }

  /** Bounce off buildings/trees/pillars; off-centre hits spin the vehicle. Returns impact speed. */
  collideWorld(world: World, dt = 1 / 60): number {
    let impact = 0;
    // solid box against the world, checked along the path moved this frame (fast cars can't jump through a pole)
    if (this.type !== 'bike' && this.y < 2.5) {
      // pass 1: the frame's move in small steps; on a hit, pass 2 carries on with what is left of the move using
      // the velocity after the hit, so a car glancing off a wall slides along it instead of stopping dead (pinned)
      let sx0 = Number.isFinite(this.x0) ? this.x0 : this.x, sz0 = Number.isFinite(this.z0) ? this.z0 : this.z;
      let mx = this.x - sx0, mz = this.z - sz0;
      const fx = Math.cos(this.h), fz = Math.sin(this.h);
      for (let pass = 0; pass < 2; pass++) {
        const steps = Math.min(10, Math.max(1, Math.ceil(Math.hypot(mx, mz) / 0.25)));
        let hitAt = 0;
        for (let k = 1; k <= steps; k++) {
          this.x = sx0 + (mx * k) / steps; this.z = sz0 + (mz * k) / steps;
          let hitHere = false;
          for (let it = 0; it < 3; it++) {
            const cs = world.boxContacts(this.x, this.z, fx, fz, this.halfL, this.halfW, this.y, this.vx, this.vz);
            if (!cs.length) break;
            hitHere = true;
            for (const c of cs) {
              this.x += c.nx * c.pen; this.z += c.nz * c.pen;
              const ox = c.px - this.x, oz = c.pz - this.z;
              const cvx = this.vx - this.w * oz, cvz = this.vz + this.w * ox;
              const vn = cvx * c.nx + cvz * c.nz;
              if (vn >= 0) continue;
              impact = Math.max(impact, -vn);
              const e = -vn > 8 ? 0.12 : 0.2;
              // impulse at the contact point (a corner hit spins the car)
              const rn = ox * c.nz - oz * c.nx, kInv = 1 + (rn * rn) / this.inertia;
              const j = (-(1 + e) * vn) / kInv;
              this.vx += c.nx * j; this.vz += c.nz * j;
              this.w += (rn * j) / this.inertia * 0.7;
              // scraping: friction in proportion to how hard it hit (a light touch slides on, a smash drags)
              const tx = -c.nz, tz = c.nx, vt = this.vx * tx + this.vz * tz;
              const dvt = Math.sign(vt) * Math.min(Math.abs(vt), 0.3 * j);
              this.vx -= tx * dvt; this.vz -= tz * dvt;
            }
          }
          if (hitHere) { hitAt = k; break; }
        }
        if (!hitAt || hitAt === steps) break;
        // the rest of this frame's move, along the wall
        const rem = ((steps - hitAt) / steps) * dt;
        sx0 = this.x; sz0 = this.z; mx = this.vx * rem; mz = this.vz * rem;
      }
      this.x0 = NaN; this.z0 = NaN;
    }
    const boxed = this.type !== 'bike' && this.y < 2.5;   // solids already handled by the box above
    if (!boxed && Number.isFinite(this.x0)) {
      // bikes (and cars up high) collide as circles: sweep the step's move so a fast bike can't skip through a post
      const mx = this.x - this.x0, mz = this.z - this.z0, L = Math.hypot(mx, mz);
      if (L > 0.3) {
        const n = Math.min(12, Math.ceil(L / 0.3)), ex = this.x, ez = this.z;
        for (let k = 1; k < n; k++) {
          this.x = this.x0 + (mx * k) / n; this.z = this.z0 + (mz * k) / n;
          if (this.circles().some((c) => world.resolveCircle({ x: c.x, z: c.z }, c.r, this.y).hit)) break;
          if (k === n - 1) { this.x = ex; this.z = ez; }
        }
      }
      this.x0 = NaN; this.z0 = NaN;
    }
    for (const c of this.circles()) {
      if (boxed && this.y <= 0.6) break;
      const p = { x: c.x, z: c.z };
      let r = boxed ? { hit: false, nx: 0, nz: 0 } : world.resolveCircle(p, c.r, this.y);
      if (!r.hit && this.y > 0.6 && !this.airborne) {   // up on a flyover: the parapets hold the car on the deck
        const bw = world.bridgeWall(c.x, c.z, this.y, c.r);
        if (bw) { p.x = c.x + bw.nx * bw.pen; p.z = c.z + bw.nz * bw.pen; r = { hit: true, nx: bw.nx, nz: bw.nz }; }
      }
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
    if (impact > 4) this.assistOff = Math.max(this.assistOff, Math.min(0.8, impact * 0.05));   // a real hit can spin the car
    this.limitSpin();
    return Math.max(impact, this.vertical(world, dt));
  }

  /** Angular limits: a car knocked about turns at most ~1 turn a second (yaw) and tumbles at most ~1.3 turns a
   *  second (roll / pitch). Stacked impulses from several contacts in one step can't spin it up like a top. */
  limitSpin() {
    const wMax = this.type === 'bike' ? 7 : this.type === 'bus' || this.type === 'truck' ? 3 : 6;
    this.w = clamp(this.w, -wMax, wMax);
    this.wr = clamp(this.wr, -8, 8); this.wp = clamp(this.wp, -8, 8);
  }
  /** Gravity, leaving the ground over crests / ledges, landing, and tilt on slopes. Returns landing impact. */
  private vertical(world: World, dt: number): number {
    const s = this.spec;
    const ny = world.heightAt(this.x, this.z, this.y);
    let impact = 0;
    if (!this.airborne) {
      // A kerb edge (a step much steeper than any ramp: > 12 % over this step's travel) is climbed by the tyres and
      // taken by the springs. It must not turn into vertical speed, or the car is thrown off on the next step.
      const dy = ny - this.y, run = Math.hypot(this.vx, this.vz) * dt;
      if (Math.abs(dy) > 0.04 && Math.abs(dy) < 0.3 && Math.abs(dy) > run * 0.12) {
        this.y = ny; this.vy = 0;
        this.kerbKick = Math.min(1, Math.hypot(this.vx, this.vz) / 12) * Math.sign(dy);
      }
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
        this.landKick = Math.max(this.landKick, impact);
        if (impact > 4) { this.vy = impact * 0.22; this.vx *= 0.8; this.vz *= 0.8; }
        else { this.vy = 0; this.airborne = false; }
      }
    }
    this.landImpact = impact;
    return impact > 3 ? impact * 0.8 : 0;
  }

  /* ---------------- the person at the wheel ---------------- */
  /** driver's health; shot dead (slumped over the wheel, the car rolls on) */
  occHp = 100; occDead = false; deadSteer = 0; private slump = 0;
  /** Where a bullet from o along d meets the driver (chest or head): distance and whether it is the head. */
  occupantHit(o: THREE.Vector3, d: THREE.Vector3): { t: number; head: boolean } | null {
    if (this.wrecked || this.flipped || this.deployed) return null;
    if (!(this.driver === 'ai' || this.driver === 'police' || this.occDead)) return null;
    const sp = this.seatSpot(), fx = Math.cos(this.h), fz = Math.sin(this.h);
    const lean = this.slump * 0.35;
    let best: { t: number; head: boolean } | null = null;
    for (const [lx, ly, r, head] of [[sp.x - 0.04 + lean * 0.5, sp.y + 0.36 - lean * 0.1, 0.27, false], [sp.x + lean, sp.y + 0.72 - lean * 0.3, 0.15, true]] as [number, number, number, boolean][]) {
      const cx = this.x + lx * fx - sp.z * fz, cz = this.z + lx * fz + sp.z * fx, cy = this.y + ly;
      const ox = o.x - cx, oy = o.y - cy, oz = o.z - cz;
      const b = ox * d.x + oy * d.y + oz * d.z, c = ox * ox + oy * oy + oz * oz - r * r, disc = b * b - c;
      if (disc < 0) continue;
      const t = -b - Math.sqrt(disc);
      if (t > 0 && (!best || t < best.t)) best = { t, head };
    }
    return best;
  }

  private holes = 0;
  private ray = new THREE.Raycaster();
  /** Body parts that take damage (not wheels, not the person in the seat). */
  private bodyMeshes(): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    const walk = (o: THREE.Object3D) => {
      if (o === this.seat || o.userData.wheel || o === this.rider || o.userData.decal || o.userData.lod) return;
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
    const hits = this.ray.intersectObjects(this.bodyMeshes(), false);
    const h = hits[0];
    if (!h) return null;
    const m = h.object as THREE.Mesh;
    this.marked = true;
    if (isGlass(m) || m.userData.cracked) {
      if (!m.userData.cracked) { m.userData.cracked = true; m.material = crackedGlass(); return 'glass'; }
      if (Math.random() < 0.5) { m.visible = false; return 'smash'; }   // falls out
      return 'glass';
    }
    if (this.holes++ > 60) return 'body';
    const n = h.face ? h.face.normal.clone().transformDirection(m.matrixWorld) : d.clone().negate();
    const hole = new THREE.Mesh(holeGeo, holeMat);
    hole.userData.shared = true; hole.userData.decal = true;
    this.group.add(hole);
    const p = h.point.clone().addScaledVector(n, 0.004);
    hole.position.copy(this.group.worldToLocal(p.clone()));
    hole.lookAt(p.clone().add(n));
    hole.scale.setScalar(0.7 + Math.random() * 0.6);
    return 'body';
  }
  /** The bullet went through the driver: blood on whatever is behind them (far window, door, roof lining). */
  bloodSplat(o: THREE.Vector3, d: THREE.Vector3) {
    this.group.updateMatrixWorld(true);
    this.ray.set(o, d); this.ray.far = 2.4;
    const h = this.ray.intersectObjects(this.bodyMeshes(), false)[0];
    if (!h) return;
    const n = h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : d.clone().negate();
    if (n.dot(d) > 0) n.negate();   // the side facing the driver
    const sp = new THREE.Mesh(splatGeo, bloodMat());
    sp.userData.shared = true; sp.userData.decal = true;
    this.group.add(sp);
    const p = h.point.clone().addScaledVector(n, 0.008);
    sp.position.copy(this.group.worldToLocal(p.clone()));
    sp.lookAt(p.clone().add(n));
    sp.rotateZ(Math.random() * Math.PI * 2);
    sp.scale.setScalar(0.6 + Math.random() * 0.6);
  }
  /** Smash every window (explosions, rolling over). */
  smashGlass() { this.marked = true; for (const m of this.bodyMeshes()) if (isGlass(m) || m.userData.cracked) m.visible = false; }
  /** Crumple the body around a world point, pushed in by `depth` metres. */
  dent(wx: number, wy: number, wz: number, depth: number) {
    depth = Math.min(0.24, depth);
    if (depth < 0.01 || !this.realModel) return;
    this.marked = true;
    this.zoneHit(wx, wz, depth);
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
      m.getWorldScale(sc);
      const k = 1 / Math.max(1e-4, sc.x), R = (0.6 + depth * 2.2) * k, dep = depth * k;
      inv.copy(m.matrixWorld).invert();
      lp.copy(P).applyMatrix4(inv);
      // parts the dent can't reach are left alone (copying every part of the car at once froze the game ~40 ms)
      if (!m.geometry.boundingSphere) m.geometry.computeBoundingSphere();
      const bs = m.geometry.boundingSphere!;
      if (bs.center.distanceTo(lp) > bs.radius + R) continue;
      if (!m.userData.ownGeo) {
        // this car only: a copy of just the positions; normals, UVs and the index stay shared with the model
        const src = m.geometry, g = new THREE.BufferGeometry();
        for (const n in src.attributes) g.setAttribute(n, n === 'position' ? src.attributes[n].clone() : src.attributes[n]);
        g.setIndex(src.index); g.groups = src.groups; g.boundingSphere = src.boundingSphere!.clone();
        m.geometry = g; m.userData.ownGeo = true;
      }
      ld.copy(inward).transformDirection(inv);
      if (dentJobs.length < 400) dentJobs.push({ m, lp: lp.clone(), ld: ld.clone(), R, dep, i: 0 });
    }
    dentWork(1.5);   // start straight away; the rest follows over the next frames
  }

  /** Name shown to the player (the model's own name for the supercars). */
  get name(): string {
    return (this.group.children[0]?.userData.name as string | undefined) ?? this.spec.name;
  }
  /** Camera position, set by the game each frame (drivers are only drawn near the camera). */
  static cam = { x: 0, z: 0 };
  /** set by the game: is this world point (an opening door's edge) inside a wall, another vehicle or a person? */
  static doorBlocked: ((x: number, y: number, z: number, self: Vehicle) => boolean) | null = null;
  /** the person using the door right now: not an obstacle to it (set around a doorClear check) */
  static doorUser: object | null = null;
  /** which person the player is right now (character switching) */
  static playerModel: string | undefined;
  /* ---------- who drives it and what it carries ---------- */
  /** brand on the vehicle: delivery box (bikes), stickers (cabs) */
  livery: 'zomato' | 'swiggy' | 'rapido' | 'ola' | 'uber' | null = null;
  /** what the person at the wheel wears */
  crewDress: Dress | null = null;
  setLivery(l: NonNullable<Vehicle['livery']>) {
    this.livery = l;
    if (l === 'zomato' || l === 'swiggy' || l === 'rapido') this.crewDress = l;
    if (this.type === 'police') this.crewDress = 'police';
    const body = this.group.children[0];
    if (this.type === 'bike') {
      // rider in the brand tee and helmet; delivery partners carry the insulated box on the back rack
      const col = l === 'zomato' ? 0xcb202d : l === 'swiggy' ? 0xfc8019 : 0xf5c518;
      if (!this.realModel) {
        const vis = this.rider.visible; this.group.remove(this.rider); this.rider.geometry.dispose();
        this.rider = riderModel('bike', col); this.rider.visible = vis; this.group.add(this.rider);
      }
      if (l !== 'rapido') {
        const box = new THREE.Mesh(liveryBoxGeo, liveryBoxMat(l));
        // strapped down on the pillion seat / carrier (resting on it, not floating)
        if (this.model === 'pulsar') box.position.set(-0.66, 1.25, 0);
        else box.position.set(-Math.min(this.halfL, 1.1) * 0.62, 1.12, 0);
        box.castShadow = true; box.userData.shared = true;
        const trim = new THREE.Mesh(bagTrimGeo, bagTrimMat); trim.userData.shared = true; box.add(trim);
        (this.realModel ? body : this.group).add(box);
      }
    } else if (this.realModel) {
      // cab stickers stuck on the rear doors themselves (found by casting a ray at the door skin), so they open with
      // the door and sit flat on the paint
      this.group.updateMatrixWorld(true);
      const ray = new THREE.Raycaster(), o = new THREE.Vector3(), dir = new THREE.Vector3(), q = new THREE.Quaternion();
      for (const side of [-1, 1]) {
        const door = this.doors.find((d) => d.key === (side > 0 ? 'RR' : 'RL')) ?? this.doors.find((d) => d.side === side && d.key[0] === 'R');
        const target = door ? door.p : body;
        const xs = door ? (() => { const bb = new THREE.Box3().setFromObject(door.p); const c = bb.getCenter(new THREE.Vector3()); return this.group.worldToLocal(c).x; })() : -this.halfL * 0.18;
        o.set(xs, 0.74, side * 3); this.group.localToWorld(o);
        dir.set(0, 0, -side).transformDirection(this.group.matrixWorld);
        ray.set(o, dir); ray.far = 4;
        const hit = ray.intersectObject(target, true).find((h) => !((h.object as THREE.Mesh).material as THREE.Material).transparent);
        const st = new THREE.Mesh(stickerGeo, stickerMat(l));
        st.userData.shared = true; st.userData.decal = true;
        if (hit && hit.face) {
          const n = hit.face.normal.clone().transformDirection(hit.object.matrixWorld);
          if (n.dot(dir) > 0) n.negate();
          st.position.copy(hit.point).addScaledVector(n, 0.004);
          st.quaternion.copy(q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), n));
          // keep the text level (rotate about the normal so the sticker's x runs along the car)
          const along = new THREE.Vector3(side, 0, 0).transformDirection(this.group.matrixWorld).projectOnPlane(n).normalize();
          const curX = new THREE.Vector3(1, 0, 0).applyQuaternion(st.quaternion);
          const ang = Math.atan2(new THREE.Vector3().crossVectors(curX, along).dot(n), curX.dot(along));
          st.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(n, ang));
          target.attach(st);
        } else {
          st.position.set(xs, 0.72, side * (this.halfW + 0.012)); st.rotation.y = side > 0 ? 0 : Math.PI;
          body.add(st);
        }
      }
    }
  }
  /** a simple seated figure for drivers too far away for the full person (so no car drives itself) */
  private farDriver: THREE.Mesh | null = null;
  private seat: THREE.Object3D | null = null;
  private seatPlayer = false;
  private seatName: string | undefined;
  /** Model of the person who climbed into the driver's seat (an NPC keeps the same look once seated). */
  driverLook: string | null = null;
  /** Which person (model) is seen in the driver's seat, if anyone. */
  get seatLook(): string | undefined { return (this.seat?.userData.look as string | undefined) ?? this.driverLook ?? undefined; }
  /** Someone is climbing in or out of the driver's seat right now (carseat.ts moves them): leave the seat alone. */
  seatHeld = false;
  /** the driver's seat figure was put there by someone climbing in (stays while the rest of the crew is out) */
  private seatFilled = false;
  /** Put a seated person (from seatedHuman, posed by carseat.ts) in the driver's seat as this car's driver figure. */
  takeSeat(h: THREE.Object3D, isPlayer: boolean, look?: string) {
    if (this.seat && this.seat !== h) this.group.remove(this.seat);
    this.seat = h; this.seatPlayer = isPlayer; this.seatFilled = true;
    this.seatName = isPlayer ? Vehicle.playerModel : look;
    if (!isPlayer) this.driverLook = look ?? null;
    const sp = this.seatSpot();
    h.position.set(sp.x, 0, sp.z); h.rotation.set(0, 0, 0);
    if (h.parent !== this.group) this.group.add(h);
    this.seatHeld = false;
  }
  /** Hand the driver figure over to carseat.ts (someone climbs out): it stays in the car's group, now theirs to move. */
  releaseSeat(): THREE.Object3D | null {
    const h = this.seat;
    this.seat = null; this.slump = 0; this.seatFilled = false;
    if (h) { h.visible = true; this.seatHeld = true; }
    return h;
  }
  /** The front door on one side (+1 right, -1 left) of a car with doors: its key, and whether it was torn off. */
  frontDoorOn(side: number): { key: string; gone: boolean } | null {
    const H = this.doorHinges();
    let best: { key: string; gone: boolean } | null = null, bx = -Infinity;
    for (const d of this.doors) { const h = H.get(d.key)!; if ((Math.sign(h.z) || 1) === side && h.x > bx) { bx = h.x; best = { key: d.key, gone: d.gone }; } }
    return best;
  }
  /** How far a door is open (rad), 0 for a missing one. */
  doorAngle(key: string): number { return this.doors.find((d) => d.key === key && !d.gone)?.ang ?? 0; }
  /** Where the driver sits, in the car's own frame (x forward, z to the driver's side). */
  driverSeat() { return this.seatSpot(); }
  /** True for vehicles you climb into through a door (not bikes, autos). */
  get hasDoors() { return this.doors.some((d) => !d.gone && d.key === this.driverDoorKey); }
  /** World point outside the driver's door (where you stand to open it), and car-frame half width. */
  /** Hinge of every door in the car's own frame (x forward, z right), worked out once. */
  private hinges: Map<string, { x: number; z: number }> | null = null;
  private doorHinges() {
    if (this.hinges) return this.hinges;
    this.hinges = new Map();
    this.group.updateMatrixWorld(true);
    const v = new THREE.Vector3();
    for (const d of this.doors) { this.group.worldToLocal(d.p.getWorldPosition(v)); this.hinges.set(d.key, { x: v.x, z: v.z }); }
    return this.hinges;
  }
  /**
   * The door nearest to (px, pz) that is still on the car: its key, where to stand to get in by it, and a point just
   * inside its opening. Falls back to the driver's door spot (bikes, autos, doors torn off).
   */
  nearestDoor(px: number, pz: number, out = 0.55): { key: string; x: number; z: number; ix: number; iz: number } {
    const W = Math.max(((this.group.children[0]?.userData.width as number | undefined) ?? 1.9) / 2, 0.5);
    const c = Math.cos(this.h), sn = Math.sin(this.h);
    const toW = (lx: number, lz: number) => ({ x: this.x + lx * c - lz * sn, z: this.z + lx * sn + lz * c });
    let best: { key: string; x: number; z: number; ix: number; iz: number } | null = null, bd = Infinity;
    const H = this.doorHinges();
    for (const d of this.doors) {
      if (d.gone) continue;
      const hg = H.get(d.key)!, side = Math.sign(hg.z) || 1;
      const stand = toW(hg.x - 0.95, side * (W + out)), inside = toW(hg.x - 0.75, side * (W - 0.45));
      const dist = Math.hypot(stand.x - px, stand.z - pz);
      if (dist < bd) { bd = dist; best = { key: d.key, x: stand.x, z: stand.z, ix: inside.x, iz: inside.z }; }
    }
    if (best) return best;
    const sp = this.driverDoorSpot(out), seat = this.driverSeat(), seatW = toW(seat.x, seat.z);
    return { key: 'driver', x: sp.x, z: sp.z, ix: seatW.x, iz: seatW.z };
  }
  /** Where to stand to use one door (key), and a point just inside it; null if that door is gone / missing. */
  doorSpotFor(key: string, out = 0.55): { x: number; z: number; ix: number; iz: number } | null {
    const d = this.doors.find((q) => q.key === key && !q.gone);
    if (!d) return null;
    const W = Math.max(((this.group.children[0]?.userData.width as number | undefined) ?? 1.9) / 2, 0.5);
    const c = Math.cos(this.h), sn = Math.sin(this.h), hg = this.doorHinges().get(key)!, side = Math.sign(hg.z) || 1;
    const toW = (lx: number, lz: number) => ({ x: this.x + lx * c - lz * sn, z: this.z + lx * sn + lz * c });
    const a = toW(hg.x - 0.95, side * (W + out)), b = toW(hg.x - 0.75, side * (W - 0.45));
    return { x: a.x, z: a.z, ix: b.x, iz: b.z };
  }
  /** Door keys: the driver's, and the other front door (passenger). */
  get driverDoor(): string | null { return this.driverDoorKey; }
  get passengerDoor(): string | null {
    const dk = this.driverDoorKey; if (!dk) return null;
    const H = this.doorHinges(), hd = H.get(dk)!;
    let best: string | null = null, bx = -Infinity;
    for (const d of this.doors) { const h = H.get(d.key)!; if (!d.gone && Math.sign(h.z) !== Math.sign(hd.z) && h.x > bx) { bx = h.x; best = d.key; } }
    return best;
  }
  /** The rear door on the kerb side (left in India), for cab passengers. */
  get kerbRearDoor(): string | null {
    const H = this.doorHinges();
    let best: string | null = null, bx = Infinity;
    for (const d of this.doors) { const h = H.get(d.key)!; if (!d.gone && h.z < 0 && h.x < bx) { bx = h.x; best = d.key; } }
    return best;
  }
  /* ---- getting in and out (shared by the player, people and police: see carseat.ts) ---- */
  /** Car-frame hinge (x forward, z right), side (+1 right) and length of a door still on the car, or null. */
  doorInfo(key: string): { x: number; z: number; side: number; len: number; front: boolean; kind: Door['kind'] } | null {
    const d = this.doors.find((q) => q.key === key && !q.gone);
    if (!d) return null;
    const H = this.doorHinges(), hg = H.get(key)!, side = Math.sign(hg.z) || 1;
    let fx = -Infinity;
    for (const q of this.doors) { const h = H.get(q.key)!; if ((Math.sign(h.z) || 1) === side) fx = Math.max(fx, h.x); }
    return { x: hg.x, z: hg.z, side, len: (d.p.userData.len as number | undefined) ?? 1.0, front: hg.x > fx - 0.3, kind: d.kind };
  }
  /** Who sits behind a door (car frame, hips): the driver's seat, the other front seat, or the back seat on that side. */
  seatFor(key: string | null): { x: number; y: number; z: number; driver: boolean } {
    const sp = this.seatSpot();
    const info = key ? this.doorInfo(key) : null;
    if (!key || !info || key === this.driverDoorKey) return { x: sp.x, y: sp.y, z: sp.z, driver: true };
    if (info.front) return { x: sp.x, y: sp.y, z: info.side * Math.abs(sp.z || 0.36), driver: false };
    return { x: info.x - 0.62, y: sp.y + 0.02, z: info.side * (Math.abs(sp.z || 0.36) + 0.02), driver: false };
  }
  /** Car-frame spot outside a door: 'in' = in the opening, beside the seat (where you sit down from / stand up at);
   *  'wait' = just behind the reach of the opening door (where you stand while it swings open);
   *  'clear' = a step out from the opening, outside the door's swing (so it can be shut). */
  doorStand(key: string | null, where: 'in' | 'wait' | 'clear'): { x: number; z: number } {
    const st = this.seatFor(key), info = key ? this.doorInfo(key) : null;
    const W = this.halfW, side = info?.side ?? (Math.sign(st.z) || 1);
    if (where === 'in') return { x: st.x, z: side * (W + 0.3) };
    if (where === 'clear') return { x: st.x - 0.15, z: side * (W + 1.25) };
    if (!info || info.kind === 'scissor') return { x: st.x - 0.25, z: side * (W + 0.55) };
    return info.kind === 'coach' ? { x: info.x + info.len + 0.3, z: side * (W + 0.45) } : { x: info.x - info.len - 0.3, z: side * (W + 0.45) };
  }
  /** Car frame to world (x, z). */
  toWorld(lx: number, lz: number) { const c = Math.cos(this.h), sn = Math.sin(this.h); return { x: this.x + lx * c - lz * sn, z: this.z + lx * sn + lz * c }; }
  /** Can this door swing open far enough to climb through (no wall, car or person in the way), with room to stand
   *  in the opening? Doors already open count as clear if nothing stands in the opening. */
  doorClear(key: string | null, ang = 0.85): boolean {
    if (!key) return true;
    const d = this.doors.find((q) => q.key === key && !q.gone);
    if (!d) return false;
    const blocked = Vehicle.doorBlocked;
    if (!blocked) return true;
    const y = this.y + 0.9;
    for (const w of ['in', 'clear'] as const) {
      const p = this.doorStand(key, w), q = this.toWorld(p.x, p.z);
      if (blocked(q.x, w === 'in' ? y : y - 0.4, q.z, this)) return false;
    }
    if (d.kind === 'scissor') return true;
    const a0 = d.ang;
    d.ang = Math.max(a0, ang);
    this.group.updateMatrixWorld(true);
    const hit = this.doorHits(d);
    d.ang = a0; this.poseDoor(d);
    return !hit;
  }
  driverDoorSpot(out = 0.55): { x: number; z: number } {
    const sp = this.seatSpot();
    const W = ((this.group.children[0]?.userData.width as number | undefined) ?? 1.9) / 2;
    const side = this.type === 'bike' || this.type === 'auto' || this.type === 'erick' ? 1 : Math.sign(sp.z) || 1;
    // stand in the opening, just behind the swinging door (hinge is at its front edge)
    const hinge = this.driverDoorKey !== null ? this.driverHingeX : null;
    const lx = hinge !== null ? hinge - 0.95 : sp.x - 0.2, lz = side * (Math.max(W, 0.5) + out);
    const c = Math.cos(this.h), sn = Math.sin(this.h);
    return { x: this.x + lx * c - lz * sn, z: this.z + lx * sn + lz * c };
  }
  private swAt?: THREE.Vector3 | null;
  /** where the model's steering wheel sits in the car's own frame (x forward, z right), once */
  private swLocal(): THREE.Vector3 | null {
    if (this.swAt !== undefined) return this.swAt;
    if (!this.steerWheel) return (this.swAt = null);
    const g = this.group, keep = [g.position.clone(), g.quaternion.clone()];
    g.position.set(0, 0, 0); g.quaternion.identity(); g.updateMatrixWorld(true);
    this.swAt = this.steerWheel.o.getWorldPosition(new THREE.Vector3());
    g.position.copy(keep[0] as THREE.Vector3); g.quaternion.copy(keep[1] as THREE.Quaternion); g.updateMatrixWorld(true);
    return this.swAt;
  }
  private seatSpot(): { kind: SeatKind; x: number; y: number; z: number } {
    const L = (this.group.children[0]?.userData.length as number | undefined) ?? this.spec.halfLen * 2;
    switch (this.type) {
      case 'bus': {   // behind the model's own steering wheel when it has one
        const w = this.swLocal();
        return w ? { kind: 'car', x: w.x - 0.55, y: w.y - 0.42, z: w.z } : { kind: 'car', x: L / 2 - 1.0, y: 1.35, z: 0.72 };
      }
      case 'truck': return { kind: 'car', x: L / 2 - 1.2, y: 1.4, z: 0.45 };
      case 'auto': case 'erick': return { kind: 'auto', x: 0.2, y: 0.74, z: 0 };
      case 'bike': return this.model === 'pulsar' ? { kind: 'bike', x: -0.3, y: 1.0, z: 0 } : { kind: 'bike', x: -0.18, y: 0.8, z: 0 };
      case 'sport': return { kind: 'car', x: -0.1, y: 0.36, z: 0.36 };   // low seat
      default: {   // right-hand drive, front seat; higher up in an SUV
        const H = (this.group.children[0]?.userData.height as number | undefined) ?? 1.45;
        return { kind: 'car', x: L * 0.02, y: 0.5 + Math.max(0, H - 1.45) * 0.6, z: 0.36 };
      }
    }
  }
  /** A real person at the wheel while someone drives it (created lazily, only near the camera). */
  private updateSeat() {
    // someone who climbed in by the door (carseat.ts) sits there even while the rest of the crew is still outside
    const want = this.realModel && !this.wrecked && !this.flipped && ((!this.crewOut && (this.driver === 'ai' || this.driver === 'police' || this.driver === 'player' || this.occDead)) || this.seatFilled);
    const dCam = Math.hypot(this.x - Vehicle.cam.x, this.z - Vehicle.cam.z), near = dCam < 45;
    if (this.seatHeld) { if (this.farDriver) this.farDriver.visible = false; return; }   // someone getting in / out
    if (!want || !near) {
      if (this.seat) this.seat.visible = false;
      const far = want && dCam < Vehicle.LOD_FAR && this.driver !== 'player';
      if (far && !this.farDriver) {
        const sp = this.seatSpot();
        this.farDriver = new THREE.Mesh(farDriverGeo, farDriverMat(this.crewDress));
        this.farDriver.position.set(sp.x - 0.05, sp.y, sp.z); this.farDriver.userData.shared = true; this.farDriver.userData.decal = true;
        this.group.add(this.farDriver);
      }
      if (this.farDriver) this.farDriver.visible = far;
      return;
    }
    if (this.farDriver) this.farDriver.visible = false;
    const isP = this.driver === 'player';
    if (!this.seat || this.seatPlayer !== isP || (isP && this.seatName !== Vehicle.playerModel) || (!isP && this.driverLook !== null && this.type !== 'bike' && this.seatName !== this.driverLook)) {
      if (this.seat) this.group.remove(this.seat);
      const sp = this.seatSpot();
      // on the motorbike: hands on the grips, feet on the pegs (measured on the model, tools/bike-measure.mjs);
      // delivery partners and bike-taxi riders are men, like nearly all of them in Delhi
      const reach = this.type === 'bike' && this.model === 'pulsar' ? {
        hands: [new THREE.Vector3(0.62, 1.0, -0.33), new THREE.Vector3(0.62, 1.0, 0.33)] as [THREE.Vector3, THREE.Vector3],
        feet: [new THREE.Vector3(0.2, 0.4, -0.24), new THREE.Vector3(0.2, 0.4, 0.24)] as [THREE.Vector3, THREE.Vector3],
      } : undefined;
      const crewMan = !isP && this.type === 'bike' && this.crewDress ? (Math.random() < 0.5 ? 'rp_eric' : 'rp_nathan') : !isP ? this.driverLook ?? undefined : undefined;
      this.seat = seatedHuman(sp.kind, sp.y, isP, isP ? Vehicle.playerModel : crewMan, reach);
      this.seatPlayer = isP; this.seatName = isP ? Vehicle.playerModel : this.driverLook ?? undefined;
      if (!this.seat) return;
      if (!isP && this.crewDress) {   // uniformed driver / rider, cap or helmet on
        dressHuman(this.seat, this.crewDress);
        if (this.type === 'bike') addBackPrint(this.seat, this.crewDress);
        const hd = headBone(this.seat);
        if (hd) {
          this.seat.updateMatrixWorld(true);
          const v = hd.getWorldPosition(new THREE.Vector3()); this.seat.worldToLocal(v);
          const hat = makeHat(this.crewDress); hat.position.set(v.x + 0.02, v.y + 0.17, v.z); this.seat.add(hat);
        }
      }
      this.seat.position.set(sp.x, 0, sp.z);
      this.group.add(this.seat);
    }
    this.seat.visible = true;
    // shot dead: slumps forward over the wheel and a little towards the door (pivoting at the hips)
    this.slump += ((this.occDead ? 1 : 0) - this.slump) * 0.12;
    if (this.slump > 0.001 || this.seat.rotation.z !== 0) {
      const sp = this.seatSpot(), th = -0.6 * this.slump, hy = sp.y;
      this.seat.rotation.set(0.1 * this.slump, 0, th);
      this.seat.position.set(sp.x + hy * Math.sin(th), hy * (1 - Math.cos(th)), sp.z);
    }
  }
  /* ================= lamps ================= */
  private lampList: Lamp[] = [];
  /** 0 off, 1 dipped, 2 main beam */
  headMode = 0;
  braking = false; reversing = false;
  /** -1 left, 1 right, 2 hazard warning, 0 off */
  indicator = 0;
  /** night: every driver has the lamps on */
  static night = false;
  private buildLamps(L: { head: number[][]; tail: number[][] }) {
    // the lamp finder returns many hits per lens: merge them into at most two glows per side at each end
    // (every glow is its own draw call and its own matrix to update)
    const merge = (pts: number[][]) => {
      const out: number[][] = [];
      for (const side of [-1, 1]) {
        const ps = pts.filter((p) => (Math.sign(p[2]) || 1) === side).sort((a, b) => Math.abs(b[2]) - Math.abs(a[2]));
        const groups: number[][][] = [];
        for (const p of ps) { const g = groups.find((q) => Math.hypot(q[0][1] - p[1], q[0][2] - p[2]) < 0.32); if (g) g.push(p); else groups.push([p]); }
        for (const g of groups.slice(0, 2)) out.push([0, 1, 2].map((i) => g.reduce((a, q) => a + q[i], 0) / g.length));
      }
      return out;
    };
    L = { head: merge(L.head), tail: merge(L.tail) };
    const add = (kind: Lamp['kind'], p: number[], color: number, front: boolean, dz = 0, dy = 0) => {
      const sp = new THREE.Sprite(lampMat(color));
      sp.position.set(p[0] + (front ? 0.04 : -0.04), p[1] + dy, p[2] + dz);
      sp.visible = false; sp.userData.decal = true; sp.renderOrder = 2;
      sp.matrixAutoUpdate = false; sp.updateMatrix();   // fixed on the body: only rebuilt when its size changes
      this.group.add(sp);
      this.lampList.push({ s: sp, kind, side: Math.sign(p[2]) || 1, front, broken: false, size: 0 });
    };
    for (const p of L.head) { add('head', p, 0xfff4dc, true); add('ind', p, 0xff9a1a, true, Math.sign(p[2]) * 0.17, -0.05); }
    for (const p of L.tail) { add('tail', p, 0xff1e14, false); add('rev', p, 0xffffff, false, -Math.sign(p[2]) * 0.2, -0.06); add('ind', p, 0xff9a1a, false, Math.sign(p[2]) * 0.13, 0.02); }
  }
  private updateLamps(t: number) {
    if (!this.lampList.length) return;
    const near = !this.wrecked && Math.hypot(this.x - Vehicle.cam.x, this.z - Vehicle.cam.z) < 140;
    const blink = Math.floor(t * 2.8) % 2 === 0;
    const head = this.driver || this.headMode ? Math.max(this.headMode, Vehicle.night && this.driver ? 1 : 0) : 0;
    for (const L of this.lampList) {
      let size = 0;
      if (near && !L.broken) {
        // smaller by day (a lit lens), bigger halos at night
        const k = Vehicle.night ? 1.5 : 1;
        if (L.kind === 'head') size = (head === 2 ? 0.95 : head === 1 ? 0.62 : 0) * k;
        else if (L.kind === 'tail') size = (this.braking ? 0.62 : head ? 0.34 : 0) * k;
        else if (L.kind === 'rev') size = this.reversing ? 0.42 * k : 0;
        else size = blink && (this.indicator === 2 || (this.indicator !== 0 && this.indicator === L.side)) ? 0.45 * k : 0;
      }
      if (size !== L.size) { L.size = size; L.s.visible = size > 0; if (size) { L.s.scale.setScalar(size); L.s.updateMatrix(); } }
    }
  }
  /** Smash the lamps at one end (and one side) of the car. */
  breakLamps(front: boolean, side: number) {
    let n = 0;
    for (const L of this.lampList) if (L.front === front && !L.broken && (side === 0 || L.side === side)) { L.broken = true; n++; L.s.visible = false; L.size = 0; }
    return n;
  }
  get headlightsWork() { return this.lampList.filter((l) => l.kind === 'head' && !l.broken).length; }

  /* ================= doors ================= */
  doors: Door[] = [];
  rotors: { o: THREE.Object3D; axis: 'x' | 'y' | 'z'; tail: boolean }[] = [];
  /** the steering wheel inside (models that have it as its own part): turns lock to lock with the front wheels */
  steerWheel: { o: THREE.Object3D; axis: THREE.Vector3; q0: THREE.Quaternion } | null = null;
  /** dial needles in the instrument cluster (models that have them): speedometer and rev counter */
  needles: { o: THREE.Object3D; key: 'speedo' | 'tacho'; axis: THREE.Vector3; q0: THREE.Quaternion; table: [number, number][]; a: number }[] = [];
  /** needle turn (radians about its axis) for a reading, from the dial's calibration */
  static dial(t: [number, number][], val: number): number {
    let deg = t[t.length - 1][1];
    if (val <= t[0][0]) deg = t[0][1];
    else for (let i = 1; i < t.length; i++) if (val <= t[i][0]) { const [v0, d0] = t[i - 1], [v1, d1] = t[i]; deg = d0 + (d1 - d0) * (val - v0) / (v1 - v0); break; }
    return -deg * Math.PI / 180;   // clockwise as the driver sees it = negative about the axis pointing at the driver
  }
  private static swQ = new THREE.Quaternion();
  /** rear wheels locked by the handbrake / driven wheels spinning (drawn that way) */
  private hbLock = false; private spinRot = 0;
  /** 'driver' = front right (right-hand drive), 'all', or a door key (FL FR RL RR) */
  /** The real driver's door: the front door on the seat side (models loaded turned round have their labels swapped). */
  private driverKey: string | null | undefined;
  private get driverDoorKey(): string | null {
    if (this.driverKey !== undefined) return this.driverKey;
    if (!this.doors.length) return (this.driverKey = null);
    this.group.updateMatrixWorld(true);
    const sz = this.seatSpot().z, v = new THREE.Vector3();
    let best: Door | null = null, bx = -Infinity;
    for (const d of this.doors) {
      this.group.worldToLocal(d.p.getWorldPosition(v));
      if (Math.sign(v.z) === Math.sign(sz || 1) && v.x > bx) { bx = v.x; best = d; }
    }
    if (best) this.driverHingeX = bx;
    return (this.driverKey = (best ?? this.doors[0]).key);
  }
  private driverHingeX: number | null = null;
  setDoor(which: string, open: boolean) {
    const dk = which === 'driver' ? this.driverDoorKey : null;
    for (const d of this.doors) {
      if (d.gone || !(which === 'all' || d.key === which || (which === 'driver' && d.key === dk))) continue;
      d.open = open;
      if (open) { d.latched = false; if (d.vel < 0.5) d.vel = 1.2; }
    }
  }
  toggleDoor(which: string) {
    const dk = which === 'driver' ? this.driverDoorKey : null;
    const d = this.doors.find((q) => !q.gone && (which === 'all' || q.key === which || (which === 'driver' && q.key === dk)));
    if (d) this.setDoor(which, !d.open);
  }
  get anyDoorOpen() { return this.doors.some((d) => !d.gone && d.ang > 0.05); }
  private updateDoors(dt: number) {
    if (!this.doors.length || dt <= 0) return;
    const vF = this.vx * Math.cos(this.h) + this.vz * Math.sin(this.h);
    for (const d of this.doors) {
      if (d.gone) continue;
      if (d.latched) { if (d.ang !== 0) { d.ang = 0; this.poseDoor(d); } continue; }
      // nobody holds a door open on the move: once the car rolls faster than a walk, it is pulled shut
      // (a sprung, damaged door still flaps about)
      if (d.open && !d.loose && Math.abs(vF) > 3) d.open = false;
      const maxA = d.kind === 'scissor' ? 1.2 : 1.12;
      const hinge = d.kind === 'coach' ? -1 : 1;
      for (let n = Math.ceil(dt / 0.01), i = 0; i < n; i++) {
        const h = dt / n;
        let tq = 0;
        if (!d.loose) tq += 26 * ((d.open ? maxA * 0.94 : -0.15) - d.ang);       // a hand / the check strap holds it
        tq -= 5 * d.vel;
        if (d.kind === 'scissor') { if (d.loose) tq -= 7 * Math.cos(d.ang); }    // struts hold it up unless broken
        else {
          tq -= hinge * this.accLong * 0.9 * Math.cos(d.ang);                     // brake: it swings open, accelerate: it slams
          tq -= hinge * 0.0045 * vF * Math.abs(vF) * Math.sin(d.ang + 0.08);      // the wind pushes it shut (a coach door: open)
        }
        const prev = d.ang;
        d.vel += tq * h; d.ang += d.vel * h;
        // swinging out into something (a wall, the car parked alongside, a person): the door stops against it with
        // a small knock back, it never passes through
        if (d.ang > prev && d.kind !== 'scissor' && Vehicle.doorBlocked && this.doorHits(d)) { d.ang = prev; d.vel = -Math.abs(d.vel) * 0.25; if (!d.loose) d.open = d.open && prev > 0.12; }
        if (d.ang > maxA) { d.ang = maxA; d.vel = -Math.abs(d.vel) * 0.3; }
        if (d.ang <= 0) {
          if (d.loose) { d.ang = 0; d.vel = Math.abs(d.vel) * 0.35; }
          else { d.ang = 0; d.vel = 0; d.latched = true; d.open = false; break; }
        }
      }
      // the wind tears an open door off at speed
      if (d.ang > 0.5 && Math.abs(vF) > 24 && Math.random() < dt * 2) { this.detachDoor(d); continue; }
      this.poseDoor(d);
    }
  }
  private doorTip = new THREE.Vector3();
  /** the door's trailing edge (and its middle) at handle height and lower down, posed at d.ang: touching anything? */
  private doorHits(d: Door): boolean {
    this.poseDoor(d);
    d.p.updateWorldMatrix(true, false);
    const len = (d.p.userData.len as number | undefined) ?? 1.0, dir = d.kind === 'coach' ? d.fd : -d.fd;
    for (const f of [0.97, 0.6]) for (const y of [0.85, 0.45]) {
      d.p.localToWorld(this.doorTip.set(dir * len * f, y, 0));
      if (Vehicle.doorBlocked!(this.doorTip.x, this.doorTip.y, this.doorTip.z, this)) return true;
    }
    return false;
  }
  private poseDoor(d: Door) {
    if (d.kind === 'scissor') { d.p.rotation.set(0, d.side * d.fd * d.ang * 0.12, -d.fd * d.ang); return; }
    d.p.rotation.y = (d.kind === 'coach' ? -1 : 1) * d.side * d.fd * d.ang;
  }
  /** A door comes off and bounces down the road. */
  detachDoor(d: Door, kick = 1) {
    if (d.gone) return;
    d.gone = true;
    const scene = this.group.parent;
    if (!scene) { d.p.visible = false; return; }
    this.group.updateMatrixWorld(true);
    const o = d.p;
    const m = o.matrixWorld.clone();
    o.parent?.remove(o);
    m.decompose(o.position, o.quaternion, o.scale);
    scene.add(o);
    const c = Math.cos(this.h), sn = Math.sin(this.h), sx = -sn * d.side, sz = c * d.side;   // outward on the door's side
    Vehicle.debris.push({ o, vx: this.vx + sx * 3 * kick, vy: 1.5 + Math.random() * 2 * kick, vz: this.vz + sz * 3 * kick,
      wx: (Math.random() - 0.5) * 6, wy: (Math.random() - 0.5) * 4, wz: (Math.random() - 0.5) * 6, t: 0, rest: false });
    if (Vehicle.debris.length > 24) { const old = Vehicle.debris.shift()!; old.o.parent?.remove(old.o); }
  }
  static debris: Debris[] = [];
  static updateDebris(dt: number, world: World) {
    const q = new THREE.Quaternion(), e = new THREE.Euler(), up = new THREE.Vector3(), flat = new THREE.Quaternion();
    for (const d of Vehicle.debris) {
      d.t += dt;
      if (d.rest) continue;
      d.vy -= 9.8 * dt;
      d.o.position.x += d.vx * dt; d.o.position.y += d.vy * dt; d.o.position.z += d.vz * dt;
      e.set(d.wx * dt, d.wy * dt, d.wz * dt); q.setFromEuler(e); d.o.quaternion.multiply(q);
      const gy = world.heightAt(d.o.position.x, d.o.position.z, d.o.position.y) + 0.06;
      if (d.o.position.y < gy) {
        d.o.position.y = gy;
        d.vy = Math.abs(d.vy) * 0.3; d.vx *= 0.6; d.vz *= 0.6; d.wx *= 0.5; d.wy *= 0.5; d.wz *= 0.5;
        // settle flat on the road (panel face down)
        up.set(0, 0, 1).applyQuaternion(d.o.quaternion);
        flat.setFromUnitVectors(up, new THREE.Vector3(0, up.y >= 0 ? 1 : -1, 0)).multiply(d.o.quaternion);
        d.o.quaternion.slerp(flat, 0.35);
        if (Math.hypot(d.vx, d.vz) < 0.4 && d.vy < 0.8) { d.rest = true; d.o.quaternion.copy(flat); }
      }
    }
  }

  /* ================= damage you can feel ================= */
  /** crush per side (0..1+): front smashes the lamps and then the engine, sides spring and tear the doors */
  zone = { front: 0, rear: 0, left: 0, right: 0 };
  /** bent steering after a front-corner hit (pulls to one side) */
  align = 0;
  /** engine damage 0..1: less power, steam then smoke from the bonnet */
  get engineDmg() { return this.type === 'heli' ? Math.max(0, 1 - this.hp / this.maxHp - 0.4) : clamp((this.zone.front - 0.55) / 0.6, 0, 1); }
  private zoneHit(wx: number, wz: number, depth: number) {
    const dx = wx - this.x, dz = wz - this.z, c = Math.cos(this.h), sn = Math.sin(this.h);
    const along = dx * c + dz * sn, lat = -dx * sn + dz * c;
    const k = depth * 4.5;
    const side = Math.sign(lat) || 1;
    if (Math.abs(along) / this.spec.halfLen > Math.abs(lat) / 1.0 * 0.85) {
      if (along > 0) {
        this.zone.front += k;
        if (this.zone.front > 0.3) this.breakLamps(true, Math.abs(lat) > 0.3 ? side : 0);
        if (Math.abs(lat) > 0.35) this.align += side * k * 0.05;
      } else {
        this.zone.rear += k;
        if (this.zone.rear > 0.3) this.breakLamps(false, Math.abs(lat) > 0.3 ? side : 0);
      }
    } else {
      const key = side > 0 ? 'right' : 'left';
      this.zone[key] += k;
      const doors = this.doors.filter((d) => !d.gone && d.side === side);
      // the hit door: nearest along the car
      doors.sort((a, b) => Math.abs((a.key[0] === 'F' ? 0.6 : -0.6) - along) - Math.abs((b.key[0] === 'F' ? 0.6 : -0.6) - along));
      const d = doors[0];
      if (d) {
        if (d.ang > 0.3 && k > 0.15) this.detachDoor(d, 1.4);                    // hit while open: ripped off
        else if (this.zone[key] > 1.1 && Math.random() < 0.5) this.detachDoor(d);
        else if (this.zone[key] > 0.5) { d.loose = true; d.latched = false; d.vel = 2; }   // sprung: swings about
      }
    }
    this.align = clamp(this.align, -0.12, 0.12);
  }

  /* ================= helicopter ================= */
  flyY = 0; rpm = 0;
  att = { p: 0, r: 0 };
  private rotorDisc: THREE.Mesh | null = null;
  /** Flight: collective (up / down), cyclic (W/S nose down/up, banks into turns), pedals (A/D yaw). The rotor needs a few
   *  seconds to spool up; with no input it levels out and holds its height. Returns an impact speed on hard contact. */
  fly(dt: number, f: number, r: number, up: boolean, down: boolean, world: World, engineOn: boolean): number {
    const g = 9.8;
    const want = engineOn && !this.wrecked && this.burnT < 0 ? 1 : 0;
    this.rpm += (want - this.rpm) * Math.min(1, dt * (want ? 0.75 : 0.1));   // ~3 s from cold to lift-off power
    const ground = this.groundUnder(world);
    const onGround = this.y <= ground + 0.03 && this.vy <= 0.05;
    let col = up ? 1 : down ? -1 : clamp(-this.vy * 0.45, -0.6, 0.6);
    if (!want) col = -0.3;
    if (onGround && !up) col = Math.min(col, -0.2);                                  // sits on its skids
    const lift = this.rpm > 0.25 ? this.rpm * this.rpm : 0;
    const T = g * lift * (1 + 0.38 * col) * (1 - 0.35 * this.engineDmg);
    const fx = Math.cos(this.h), fz = Math.sin(this.h);
    let vF = this.vx * fx + this.vz * fz, vL = -this.vx * fz + this.vz * fx;
    const air = !onGround;
    this.att.p += ((air ? -f * 0.46 : 0) - this.att.p) * Math.min(1, dt * 2.2);
    this.att.r += ((air ? r * 0.42 * Math.min(1, Math.abs(vF) / 12) : 0) - this.att.r) * Math.min(1, dt * 2.2);
    if (air || this.rpm > 0.85) this.w += (r * (0.95 - 0.4 * Math.min(1, Math.abs(vF) / 40)) * (air ? 1 : 0.6) - this.w) * Math.min(1, dt * 2.5);
    else this.w *= Math.max(0, 1 - dt * 6);
    this.h += this.w * dt;
    const aUp = T * Math.cos(this.att.p) * Math.cos(this.att.r) - g;
    const aF = T * Math.sin(-this.att.p);
    vF += (aF - 0.02 * vF - 0.0005 * vF * Math.abs(vF)) * dt;
    vL += (-0.9 * vL) * dt;                                                          // sideslip dies away: the nose leads
    this.vy += (aUp - 0.3 * this.vy) * dt;
    if (onGround) { const k = Math.max(0, 1 - dt * 3.5); vF *= k; vL *= k; if (this.vy < 0) this.vy = 0; }
    const nfx = Math.cos(this.h), nfz = Math.sin(this.h);
    this.vx = nfx * vF - nfz * vL; this.vz = nfz * vF + nfx * vL;
    this.x += this.vx * dt; this.z += this.vz * dt; this.y += this.vy * dt;
    let impact = 0;
    const gr = this.groundUnder(world);
    if (this.y <= gr) {
      const tilt = Math.max(Math.abs(this.att.p), Math.abs(this.att.r));
      if (this.vy < -0.5) impact = -this.vy * (tilt > 0.5 ? 2 : 1);
      this.y = gr; if (this.vy < 0) this.vy = 0;
    }
    this.airborne = this.y > gr + 0.05;
    // fuselage against buildings and trees at its height; the rotor disc too
    const hit = this.heliCollide(world);
    this.speed = vF;
    this.slip = 0;
    return Math.max(impact > 4 ? impact * 1.5 : 0, hit);
  }
  private groundUnder(world: World) { return Math.max(world.heightAt(this.x, this.z, this.y), world.roofAt(this.x, this.z, this.y)); }
  private heliCollide(world: World): number {
    let impact = 0;
    for (const c of this.circles()) {
      const p = { x: c.x, z: c.z };
      const r = world.resolveCircleAt(p, c.r, this.y + 0.3);
      if (!r.hit) continue;
      this.x += p.x - c.x; this.z += p.z - c.z;
      const vn = this.vx * r.nx + this.vz * r.nz;
      if (vn < 0) { impact = Math.max(impact, -vn); this.vx -= r.nx * vn * 1.3; this.vz -= r.nz * vn * 1.3; }
    }
    // rotor strike: blades meet a wall or a tree
    if (this.rpm > 0.3 && world.solidAtTop(this.x, this.z, 4.6, this.y + 3.1)) {
      impact = Math.max(impact, 10 + Math.random() * 6);
      this.w += (Math.random() - 0.5) * 3; this.att.r += (Math.random() - 0.5) * 0.6;
      this.vx *= 0.5; this.vz *= 0.5;
    }
    return impact;
  }
  private syncHeli(sdt: number) {
    this.group.rotation.x = this.att.r + this.roll;
    this.group.rotation.z = this.att.p + this.pitch;
    this.group.position.y = this.y;
    for (const r of this.rotors) r.o.rotation[r.axis] += this.rpm * (r.tail ? 90 : 36) * sdt;
    // a faint blurred disc where the blades spin
    const main = this.rotors.find((q) => !q.tail);
    if (main && !this.rotorDisc) {
      const bb = new THREE.Box3().setFromObject(main.o, true);
      const R = Math.max(bb.max.x - bb.min.x, bb.max.z - bb.min.z) / 2;
      this.rotorDisc = new THREE.Mesh(new THREE.CircleGeometry(R, 40), new THREE.MeshBasicMaterial({ color: 0x1b1d20, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
      this.rotorDisc.rotation.x = -Math.PI / 2;
      this.rotorDisc.userData.decal = true;
      main.o.parent?.add(this.rotorDisc);
      this.rotorDisc.position.copy(main.o.position);
    }
    if (this.rotorDisc) (this.rotorDisc.material as THREE.MeshBasicMaterial).opacity = 0.16 * Math.max(0, this.rpm - 0.3);
  }

  /** Old spring model (bikes and simple box vehicles): body pitch/roll from the forces, lifted so no wheel sinks. */
  private syncSimple(sdt: number) {
    const heavy = this.type === 'bus' || this.type === 'truck';
    // body on its springs: squats under power, dives under braking, rolls out of turns, with a little overshoot
    const kP = heavy ? 0.006 : 0.010, kR = heavy ? 0.009 : 0.013;
    const tp = clamp(this.accLong * kP, -0.07, 0.05), trl = clamp(-this.accLat * kR, -0.09, 0.09);
    const K = heavy ? 55 : 120, C = heavy ? 8 : 12;
    for (let n = Math.ceil(sdt / 0.008), i = 0; i < n; i++) {
      const hh = sdt / n;
      this.pitchV += ((tp - this.pitchVis) * K - this.pitchV * C) * hh; this.pitchVis += this.pitchV * hh;
      this.rollV += ((trl - this.rollVis) * K - this.rollV * C) * hh; this.rollVis += this.rollV * hh;
    }
    if (this.type === 'bike' && !this.airborne) this.group.rotation.x = clamp(Math.atan(this.accLat / 9.8), -0.75, 0.75) + this.roll;   // leans into the turn
    else {
      // sagging towards flat tyres
      const fl = this.flat, sag = this.wheels.length || !this.realModel ? 1 : 1;
      const flatRoll = ((fl[1] ? 1 : 0) + (fl[3] ? 1 : 0) - (fl[0] ? 1 : 0) - (fl[2] ? 1 : 0)) * 0.03 * sag;
      const flatPitch = ((fl[2] ? 1 : 0) + (fl[3] ? 1 : 0) - (fl[0] ? 1 : 0) - (fl[1] ? 1 : 0)) * 0.02 * sag;
      this.group.rotation.x = this.rollVis + this.roll + flatRoll; this.group.rotation.z = this.pitchVis + this.pitch + this.groundPitch + flatPitch;
    }
    // keep the body above the road when it is tipped over
    const bodyH = this.type === 'bus' ? 3 : this.type === 'truck' ? 2.8 : this.type === 'bike' ? 1.1 : 1.5;
    // the model tilts about its middle at road level: lift it so the lowest tyre touches the road, never goes into it
    let lift = 0;
    if (!this.airborne && !this.flipped) {
      const fl2 = this.flat;
      const pz = this.pitchVis + (this.type === 'bike' ? 0 : ((fl2[2] ? 1 : 0) + (fl2[3] ? 1 : 0) - (fl2[0] ? 1 : 0) - (fl2[1] ? 1 : 0)) * 0.02);
      const rx = this.type === 'bike' ? 0 : this.rollVis + ((fl2[1] ? 1 : 0) + (fl2[3] ? 1 : 0) - (fl2[0] ? 1 : 0) - (fl2[2] ? 1 : 0)) * 0.03;
      const track = this.type === 'bus' || this.type === 'truck' ? 1.1 : this.type === 'auto' || this.type === 'erick' ? 0.65 : 0.82;
      lift = (this.spec.wheelbase / 2) * Math.abs(Math.sin(pz)) + track * Math.abs(Math.sin(rx));
    }
    this.group.position.y = this.y + lift + bodyH * 0.5 * (1 - Math.cos(this.roll)) * (this.airborne ? 0.4 : 1) + Math.abs(Math.sin(this.roll)) * 0.9 * (this.airborne ? 0 : 1);
  }

  /* ---------------- suspension ----------------
     Each corner has a spring and damper. The body (heave, pitch, roll) is a damped spring system driven by the
     road under each wheel and by the car's own acceleration (squat, dive, body roll); the wheels stay on the road
     and move up and down in the arches within their travel, hanging down in the air and bottoming out on landings. */
  private sus = { z: 0, vz: 0, p: 0, vp: 0, r: 0, vr: 0 };
  private wheelOff = [0, 0, 0, 0];
  /** the world, for the road height under each wheel (set by the game) */
  static world: World | null = null;
  private suspension(sdt: number) {
    const S = this.spec.susp ?? DEFAULT_SUSP, sus = this.sus, W = Vehicle.world;
    const c = Math.cos(this.h), sn = Math.sin(this.h), fl = this.flat;
    const g = [0, 0, 0, 0], gb = [0, 0, 0, 0];
    let track = 1.6, base = this.spec.wheelbase;
    const sp = Math.hypot(this.vx, this.vz);
    if (W && !this.airborne) {
      const tanP = Math.tan(this.groundPitch);
      for (const w of this.wheels) {
        const i = w.ci!, lx = w.lx!, lz = w.lz!;
        const wx = this.x + lx * c - lz * sn, wz = this.z + lx * sn + lz * c;
        // the road under this wheel, relative to the plane the car sits on, plus fine road texture at speed
        const amp = this.surface === 'grass' ? 0.04 : this.surface === 'path' ? 0.012 : 0.006;   // lawn and dirt shake the body
        const rough = amp * Math.min(1, sp / 15) * (Math.sin(wx * 1.9 + wz * 0.7) * Math.sin(wz * 2.3 - wx * 0.4));
        g[i] = W.heightAt(wx, wz, this.y) - (this.y + lx * tanP) + rough;
        gb[i] = g[i] - (fl[i] ? 0.09 : 0);   // a flat tyre lets that corner of the body down
      }
      const ws = this.wheels; track = Math.max(1.2, Math.abs(ws[0].lz! - (ws.find((q) => Math.sign(q.lz!) !== Math.sign(ws[0].lz!))?.lz ?? -ws[0].lz!)));
      const xf = ws.filter((q) => q.lx! > 0), xr = ws.filter((q) => q.lx! <= 0);
      if (xf.length && xr.length) base = xf[0].lx! - xr[0].lx!;
    }
    const om = 2 * Math.PI * S.f, k = om * om, cdamp = 2 * S.z * om;
    const zT = (gb[0] + gb[1] + gb[2] + gb[3]) / 4;
    const pT = ((gb[0] + gb[1]) - (gb[2] + gb[3])) / (2 * base) + clamp(this.accLong * S.pitch, -0.06, 0.045);
    const rT = -((gb[1] + gb[3]) - (gb[0] + gb[2])) / (2 * track) + clamp(-this.accLat * S.roll, -0.085, 0.085);
    if (this.kerbKick > 0 && !this.airborne) { sus.vz += this.kerbKick * 0.9; sus.vr += (Math.random() - 0.5) * this.kerbKick * 1.2; this.kerbKick = 0; }   // over a kerb
    if (this.landKick > 0.5 && !this.airborne) { sus.vz -= Math.min(6, this.landKick) * 0.55; this.landKick = 0; }   // springs take the landing
    for (let n = Math.ceil(sdt / 0.008), i = 0; i < n; i++) {
      const h = sdt / n;
      if (this.airborne) {   // wheels hang down, the body floats on the springs' rebound
        sus.vz += (-k * sus.z - cdamp * sus.vz) * h; sus.z += sus.vz * h;
      } else {
        sus.vz += (k * (zT - sus.z) - cdamp * sus.vz) * h; sus.z += sus.vz * h;
        sus.vp += (k * (pT - sus.p) - cdamp * sus.vp) * h; sus.p += sus.vp * h;
        sus.vr += (k * 1.1 * (rT - sus.r) - cdamp * 1.05 * sus.vr) * h; sus.r += sus.vr * h;
      }
    }
    // wheels: on the road, within their travel; past the bump stop the body is pushed up
    let push = 0;
    for (const w of this.wheels) {
      const i = w.ci!, lx = w.lx!, lz = w.lz!;
      const bodyAt = sus.z + lx * Math.sin(sus.p) - lz * Math.sin(sus.r);
      let off = this.airborne ? -S.travel : g[i] - bodyAt;
      if (off > S.travel * 0.8) { push = Math.max(push, off - S.travel * 0.8); off = S.travel * 0.8; }
      off = Math.max(-S.travel, off);
      this.wheelOff[i] += (off - this.wheelOff[i]) * Math.min(1, sdt * (this.airborne ? 6 : 40));
      w.m.position.y = w.baseY! + this.wheelOff[i];
    }
    if (push > 0) { sus.z += push; if (sus.vz < 0) sus.vz *= 0.3; }
    this.pitchVis = sus.p; this.rollVis = sus.r;
    this.group.rotation.x = sus.r + this.roll;
    this.group.rotation.z = sus.p + this.pitch + this.groundPitch;
    const bodyH = 1.5;
    this.group.position.y = this.y + sus.z + bodyH * 0.5 * (1 - Math.cos(this.roll)) * (this.airborne ? 0.4 : 1) + Math.abs(Math.sin(this.roll)) * 0.9 * (this.airborne ? 0 : 1);
  }

  private wheels: { m: THREE.Object3D; front: boolean; r: number; sign: number; ci?: number; baseY?: number; lx?: number; lz?: number }[] = [];
  private wheelRot = 0; private lastSync = -1;
  /** full-detail model and its far-away stand-in */
  private full?: THREE.Object3D; private lod?: THREE.Group; private mid?: THREE.Group;
  /** the simple model again, seen only by the shadow pass: casts the shadow while the detailed body is shown */
  private shadowLod?: THREE.Group;
  /** shot, dented, smashed: the simpler stand-ins don't show it, so it keeps full detail to LOD_NEAR */
  marked = false;
  /** distances for detail: full model within LOD_FULL, quarter-detail model to LOD_NEAR,
   *  simple model to LOD_FAR, nothing beyond */
  static LOD_FULL = 20; static LOD_NEAR = 60; static LOD_FAR = 170;
  private detail(): boolean {
    const d = Math.hypot(this.x - Vehicle.cam.x, this.z - Vehicle.cam.z);
    const show = this.type === 'heli' || d < Vehicle.LOD_FAR;
    this.group.visible = show;
    if (!show) return false;
    if (this.full && this.lod) {
      // the camera is always within ~10 m of the player's car; open doors and damage need the real model
      const busy = this.marked || this.driver === 'player' || this.doors.some((q) => q.ang !== 0 || q.gone);
      const level = d < Vehicle.LOD_FULL || (busy && d < Vehicle.LOD_NEAR) || (!this.mid && d < Vehicle.LOD_NEAR) ? 0 : d < Vehicle.LOD_NEAR ? 1 : 2;
      if (level !== this.level) {
        this.level = level;
        this.full.visible = level === 0;
        if (this.mid) this.mid.visible = level === 1;
        if (this.shadowLod) this.shadowLod.visible = level <= 1;
        this.lod.visible = level === 2;
      }
    }
    return true;
  }
  private level = -1;
  sync(t: number) {
    const sdt = this.lastSync < 0 ? 0 : Math.min(0.1, Math.max(0, t - this.lastSync));
    // first time it is drawn: stand it on the ground it was put on (a car parked on a footpath or a lawn sits on
    // that surface, not 15 cm into it or above it). Anything moving sets its own height every step after this.
    if (this.lastSync < 0 && Vehicle.world && !this.airborne && this.type !== 'heli' && !this.driver) this.y = Vehicle.world.heightAt(this.x, this.z, this.y);
    this.lastSync = t;
    if (!this.detail()) {   // out of sight: keep the body where it is, skip the visual work
      this.group.position.set(this.x, this.y, this.z);
      this.group.rotation.y = -this.h;
      return;
    }
    this.updateSeat();
    if (this.wheels.length) {
      // wheels roll with the forward speed (locked when the handbrake slides the car) and the front ones steer
      const vF = this.vx * Math.cos(this.h) + this.vz * Math.sin(this.h);
      const r = this.wheels[0].r;
      this.wheelRot -= (vF / r) * sdt;
      // driven wheels spinning up (wheelspin) turn faster than the road speed
      if (this.wheelspin) this.spinRot -= (18 + Math.abs(vF) / r * 0.6) * this.throttleNow * sdt * Math.sign(vF || 1);
      else this.spinRot *= 0.9;
      const drv = this.cfg.drive;
      for (const w of this.wheels) {
        const driven = drv === 'a' || (drv === 'f') === w.front;
        if (!(this.hbLock && !w.front)) w.m.rotation.z = (this.wheelRot + (driven ? this.spinRot : 0)) * w.sign;
        w.m.rotation.y = w.front ? -this.steerVis * 0.9 : 0;
      }
    }
    if (this.steerWheel) {
      // lock to lock = the model's turns of the wheel (a supercar ~2.2, a bus ~4.5)
      const sw = this.steerWheel, ang = (this.steerVis / this.cfg.lock) * this.cfg.turns * Math.PI;
      sw.o.quaternion.copy(sw.q0).multiply(Vehicle.swQ.setFromAxisAngle(sw.axis, ang));
      sw.o.updateMatrix();   // the model's parts do not update their own matrices (static, for speed)
    }
    if (this.needles.length) {
      // the needles follow the road speed and the engine (a little lag, like the real damped movement); clockwise
      // as the driver sees them = a negative turn about the axis pointing at the driver. Engine off: both rest.
      const on = !!this.driver && !this.wrecked;
      const kmh = Math.abs(this.vx * Math.cos(this.h) + this.vz * Math.sin(this.h)) * 3.6;
      for (const nd of this.needles) {
        const val = !on ? 0 : nd.key === 'speedo' ? kmh : this.engineRpm;
        const want = Vehicle.dial(nd.table, val);
        nd.a += (want - nd.a) * Math.min(1, sdt * 9);
        nd.o.quaternion.copy(nd.q0).multiply(Vehicle.swQ.setFromAxisAngle(nd.axis, nd.a));
        nd.o.updateMatrix();
      }
    }
    if (this.occDead && !this.realModel && !this.wrecked) { this.rider.visible = true; this.rider.rotation.z = -0.5; }
    this.group.position.set(this.x, this.y, this.z);
    this.group.rotation.y = -this.h;
    if (this.type === 'heli') { this.syncHeli(sdt); }
    else if (this.type === 'bike' || !this.wheels.length || this.wheels.some((w) => w.lx === undefined)) this.syncSimple(sdt);
    else this.suspension(sdt);
    this.updateDoors(sdt);
    this.updateLamps(t);
    if (this.lights) {
      const on = Math.floor(t * 6) % 2 === 0;
      const active = this.driver === 'police';
      this.lights[0].visible = active ? on : true;
      this.lights[1].visible = active ? !on : true;
    }
  }
}
