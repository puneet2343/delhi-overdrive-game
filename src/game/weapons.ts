import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';   // models are meshopt-compressed (tools/compress-glb.mjs)
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Effects, Surface } from './fx';
import { SurfaceProbe } from './fx';
import type { Ped } from './people';
import type { Vehicle } from './vehicles';
import type { World, Solid } from './world';

export type WeaponId = 'pistol' | 'uzi' | 'shotgun' | 'ak' | 'm416' | 'sniper' | 'minigun' | 'rpg' | 'grenade' | 'sticky';
interface Def {
  name: string; file: string; len: number; flipX: boolean; dmg: number; rate: number; auto: boolean; mag: number;
  reload: number; spread: number; range: number; zoomFov: number; twoHand: boolean; key: string;
  /** pellets per shot (shotgun), how hard a hit shoves a person, seconds of barrel spin before it fires (minigun) */
  pellets?: number; push?: number; spinUp?: number;
}
export const WEAPONS: Record<WeaponId, Def> = {
  pistol: { name: 'Pistol', file: 'gun_pistol', len: 0.2, flipX: false, dmg: 34, rate: 0.26, auto: false, mag: 15, reload: 1.2, spread: 0.012, range: 140, zoomFov: 45, twoHand: false, key: '1' },
  ak: { name: 'AK-47', file: 'gun_ak', len: 0.88, flipX: false, dmg: 30, rate: 0.1, auto: true, mag: 30, reload: 2.0, spread: 0.028, range: 260, zoomFov: 42, twoHand: true, key: '2' },
  // sniper: 10-round magazine, quick follow-up shots, and a hit that throws people / punches through cars
  sniper: { name: 'Sniper', file: 'gun_sniper', len: 1.22, flipX: false, dmg: 320, rate: 0.38, auto: false, mag: 10, reload: 2.2, spread: 0, range: 800, zoomFov: 11, twoHand: true, key: '3', push: 11 },
  rpg: { name: 'Rocket launcher', file: 'gun_rpg', len: 1.0, flipX: false, dmg: 0, rate: 1.6, auto: false, mag: 1, reload: 1.8, spread: 0.004, range: 300, zoomFov: 45, twoHand: true, key: '4' },
  grenade: { name: 'Grenade', file: '', len: 0.12, flipX: false, dmg: 0, rate: 0.9, auto: false, mag: 3, reload: 1.4, spread: 0, range: 40, zoomFov: 52, twoHand: false, key: '5' },
  // 5 again = sticky bomb (K sets them off)
  sticky: { name: 'Sticky bomb', file: 'gun_c4', len: 0.2, flipX: false, dmg: 0, rate: 0.7, auto: false, mag: 5, reload: 1.6, spread: 0, range: 40, zoomFov: 52, twoHand: false, key: '5' },
  uzi: { name: 'Uzi', file: 'gun_uzi', len: 0.34, flipX: false, dmg: 17, rate: 0.055, auto: true, mag: 32, reload: 1.5, spread: 0.045, range: 90, zoomFov: 46, twoHand: false, key: '6' },
  shotgun: { name: 'Shotgun', file: 'gun_shotgun', len: 1.0, flipX: false, dmg: 34, rate: 0.8, auto: false, mag: 6, reload: 2.4, spread: 0.055, range: 45, zoomFov: 46, twoHand: true, key: '7', pellets: 9, push: 3.5 },
  m416: { name: 'M416', file: 'gun_m416', len: 0.84, flipX: false, dmg: 27, rate: 0.075, auto: true, mag: 30, reload: 1.8, spread: 0.016, range: 300, zoomFov: 40, twoHand: true, key: '8' },
  minigun: { name: 'Minigun', file: 'gun_minigun', len: 1.15, flipX: false, dmg: 24, rate: 0.034, auto: true, mag: 300, reload: 4.0, spread: 0.04, range: 220, zoomFov: 50, twoHand: true, key: '9', spinUp: 0.55, push: 2.5 },
};
/** number-key order (the HUD slot bar) */
export const ORDER: WeaponId[] = ['pistol', 'ak', 'sniper', 'rpg', 'grenade', 'uzi', 'shotgun', 'm416', 'minigun', 'sticky'];
/** grouped like a GTA weapon wheel: handguns, shotgun, rifles, sniper, heavy, throwables (wheel + Q / scroll order) */
export const WHEEL: WeaponId[] = ['pistol', 'uzi', 'shotgun', 'ak', 'm416', 'sniper', 'minigun', 'rpg', 'grenade', 'sticky'];
/** The weapon wheel's eight groups, clockwise from the top. A group with more than one weapon remembers the
 *  one last taken; scroll / Q E switch inside it. null = fists (melee). */
export const WHEEL_CATS: { key: string; name: string; items: (WeaponId | null)[] }[] = [
  { key: 'pistol', name: 'Pistols', items: ['pistol'] },
  { key: 'smg', name: 'SMGs', items: ['uzi'] },
  { key: 'rifle', name: 'Assault rifles', items: ['ak', 'm416'] },
  { key: 'shotgun', name: 'Shotguns', items: ['shotgun'] },
  { key: 'sniper', name: 'Sniper rifles', items: ['sniper'] },
  { key: 'heavy', name: 'Heavy weapons', items: ['minigun', 'rpg'] },
  { key: 'explosive', name: 'Explosives', items: ['grenade', 'sticky'] },
  { key: 'melee', name: 'Melee', items: [null] },
];
const THROWN = (id: WeaponId | null) => id === 'grenade' || id === 'sticky';
const smooth = (t: number) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };
/** inverse of smooth (so a half-done draw can turn into a holster from the same spot) */
const invSmooth = (k: number) => 0.5 - Math.sin(Math.asin(Math.min(1, Math.max(-1, 1 - 2 * k))) / 3);
/** 1 between a and b with soft edges (e seconds / fraction) */
const win = (f: number, a: number, b: number, e = 0.12) => smooth((f - a) / e) * (1 - smooth((f - b) / e));
/** piecewise smooth path through keyframes [fraction, point] */
const path = (f: number, kf: [number, THREE.Vector3][]) => {
  if (f <= kf[0][0]) return kf[0][1].clone();
  for (let i = 1; i < kf.length; i++) if (f <= kf[i][0]) { const [f0, a] = kf[i - 1], [f1, b] = kf[i]; return a.clone().lerp(b, smooth((f - f0) / Math.max(1e-4, f1 - f0))); }
  return kf[kf.length - 1][1].clone();
};

/** Weapon types: each handles differently (posture, draw, aim speed, recoil, reload). */
export type Cat = 'pistol' | 'smg' | 'rifle' | 'shotgun' | 'sniper' | 'heavy' | 'launcher' | 'thrown';
export const CAT: Record<WeaponId, Cat> = { pistol: 'pistol', uzi: 'smg', ak: 'rifle', m416: 'rifle', shotgun: 'shotgun', sniper: 'sniper', minigun: 'heavy', rpg: 'launcher', grenade: 'thrown', sticky: 'thrown' };
export interface Handling {
  /** seconds to draw / put away */
  draw: number; holster: number;
  /** aim blend rates in / out (1/s): light guns snap up, heavy ones come up slowly */
  aimIn: number; aimOut: number;
  /** lowered: muzzle angle below level (rad; negative = tipped up, the RPG resting on the shoulder) */
  lower: number;
  /** recoil impulse: back (m), muzzle climb (rad), random side (rad), random roll (rad) */
  back: number; climb: number; side: number; roll: number;
  /** recoil spring: stiffness, damping (stiff + well damped = quick, clean recovery) */
  stiff: number; damp: number;
  /** how much of the kick the upper body takes; sway / lag with the steps and turns (weight) */
  torso: number; sway: number; lag: number;
  /** how fast you can swing round carrying it (1 = empty hands) */
  turn: number;
}
export const HANDLING: Record<Cat, Handling> = {
  pistol: { draw: 0.32, holster: 0.24, aimIn: 16, aimOut: 7, lower: 1.05, back: 0.045, climb: 0.2, side: 0.04, roll: 0.03, stiff: 170, damp: 19, torso: 0.15, sway: 1, lag: 0.6, turn: 0.9 },
  smg: { draw: 0.36, holster: 0.26, aimIn: 15, aimOut: 7, lower: 0.9, back: 0.022, climb: 0.055, side: 0.045, roll: 0.02, stiff: 230, damp: 24, torso: 0.1, sway: 0.9, lag: 0.7, turn: 0.9 },
  rifle: { draw: 0.5, holster: 0.34, aimIn: 12, aimOut: 7, lower: 0.55, back: 0.032, climb: 0.065, side: 0.028, roll: 0.015, stiff: 180, damp: 21, torso: 0.2, sway: 0.8, lag: 1, turn: 0.72 },
  shotgun: { draw: 0.52, holster: 0.36, aimIn: 11, aimOut: 7, lower: 0.55, back: 0.1, climb: 0.25, side: 0.03, roll: 0.035, stiff: 110, damp: 15, torso: 0.45, sway: 0.8, lag: 1, turn: 0.72 },
  sniper: { draw: 0.62, holster: 0.4, aimIn: 9, aimOut: 6, lower: 0.6, back: 0.07, climb: 0.17, side: 0.012, roll: 0.01, stiff: 140, damp: 19, torso: 0.3, sway: 1.3, lag: 1.2, turn: 0.68 },
  heavy: { draw: 0.85, holster: 0.55, aimIn: 6, aimOut: 5, lower: 0.12, back: 0.01, climb: 0.012, side: 0.018, roll: 0.008, stiff: 260, damp: 26, torso: 0.05, sway: 0.5, lag: 1.6, turn: 0.5 },
  launcher: { draw: 0.75, holster: 0.45, aimIn: 7, aimOut: 5, lower: -0.3, back: 0.1, climb: 0.12, side: 0.02, roll: 0.02, stiff: 90, damp: 13, torso: 0.5, sway: 0.6, lag: 1.4, turn: 0.6 },
  thrown: { draw: 0.25, holster: 0.18, aimIn: 12, aimOut: 8, lower: 0, back: 0, climb: 0, side: 0, roll: 0, stiff: 100, damp: 20, torso: 0, sway: 0.7, lag: 0.6, turn: 0.95 },
};
/** Impact power: every gun hits twice as hard as before (damage and how hard a hit shoves a person / car). */
export const IMPACT = 2;
/** how hard a bullet shoves the person it hits (before IMPACT); a kill above 4 throws the body instead of a crumple */
const PUSH_CAP = 16;
/** Per-gun recoil personality inside its type: overall strength, where the muzzle wanders (side drift: + = right,
 *  the AK climbs up and to the right), how jittery it is side to side, and a fast buzz (the minigun shakes rather
 *  than kicks). */
const KICK: Record<WeaponId, { k: number; drift: number; jitter: number; buzz: number }> = {
  pistol: { k: 1.3, drift: 0.1, jitter: 1, buzz: 0 }, uzi: { k: 1.35, drift: 0, jitter: 1.8, buzz: 0.4 },
  ak: { k: 1.6, drift: 0.45, jitter: 1.2, buzz: 0 }, m416: { k: 1.1, drift: 0.12, jitter: 0.7, buzz: 0 },
  shotgun: { k: 1.35, drift: 0, jitter: 1, buzz: 0 }, sniper: { k: 1.3, drift: 0, jitter: 0.5, buzz: 0 },
  minigun: { k: 1.5, drift: 0, jitter: 1.4, buzz: 1 }, rpg: { k: 1.3, drift: 0, jitter: 1, buzz: 0 },
  grenade: { k: 0, drift: 0, jitter: 0, buzz: 0 }, sticky: { k: 0, drift: 0, jitter: 0, buzz: 0 },
};
/** barrel heat per shot (smoke curls off the muzzle after a long burst) */
const HEAT: Partial<Record<WeaponId, number>> = { pistol: 0.06, uzi: 0.05, ak: 0.07, m416: 0.06, shotgun: 0.25, sniper: 0.3, minigun: 0.035, rpg: 0.8 };
/** how bright a gun's tracer streak is */
const TRACE: Partial<Record<WeaponId, number>> = { pistol: 0.8, uzi: 0.75, ak: 1.1, m416: 1, shotgun: 0.55, sniper: 1.6, minigun: 1.2 };
/** impact power of one bullet / pellet (sizes the dust, chips and sparks) */
const HITPOW: Partial<Record<WeaponId, number>> = { pistol: 0.8, uzi: 0.7, ak: 1.15, m416: 1, shotgun: 0.45, sniper: 2.2, minigun: 0.9 };
/** how each gun reloads: grip = magazine in the pistol grip (+ slide), mag = rifle magazine (+ bolt / charging
 *  handle), box = minigun ammo box, tube = rocket into the front, none = shotgun shells / grenades (own code) */
const RMODE: Record<WeaponId, 'grip' | 'mag' | 'box' | 'tube' | 'none'> = { pistol: 'grip', uzi: 'grip', ak: 'mag', m416: 'mag', sniper: 'mag', minigun: 'box', rpg: 'tube', shotgun: 'none', grenade: 'none', sticky: 'none' };
/** reload moments (fraction of the full reload): old mag out, new one in (the ammo counts here), slide / bolt */
const REVENTS: Record<string, { out: number; commit: number; rack: number }> = {
  grip: { out: 0.14, commit: 0.62, rack: 0.79 }, mag: { out: 0.18, commit: 0.64, rack: 0.81 },
  box: { out: 0.22, commit: 0.74, rack: 1 }, tube: { out: 1, commit: 0.7, rack: 1 }, none: { out: 1, commit: 1, rack: 1 },
};
/** shotgun shell reload: lift to the port, per shell, pump (only if it was empty), hand back */
const SG = { tin: 0.25, per: 0.38, pump: 0.45, tout: 0.2 };
const GRENADE_FUSE = 2.8;

const WOOD = 0x5e3a20;
/** colours for gun models that come plain white (material name -> colour) */
const PAINT: Partial<Record<WeaponId, Record<string, number>>> = {
  shotgun: { Material: 0x26272a, 'Material.001': WOOD, 'Material.002': 0x1b1c1e, 'Material.003': 0x121212, 'Material.004': WOOD },
};
/** Gun model normalised so the barrel points along +x, centred, `len` metres long. */
const guns = new Map<WeaponId, THREE.Object3D>();
export async function loadGuns(base: string) {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  await Promise.all(ORDER.filter((id) => WEAPONS[id].file).map(async (id) => {
    const d = WEAPONS[id];
    try {
      const g = await loader.loadAsync(`${base}/assets/models/${d.file}.glb`);
      g.scene.updateMatrixWorld(true);
      const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
      g.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || /rocket/i.test(m.name)) return;   // the RPG file has a spare rocket floating above it
        const geo = m.geometry.clone();
        // rigged guns (FBX exports: bolt / barrels on bones): their vertices are already laid out in the gun's own
        // space, while the node and bone scales are tiny / huge. Use the vertices as they are (sized below).
        if (!(m as THREE.SkinnedMesh).isSkinnedMesh) geo.applyMatrix4(m.matrixWorld);
        for (const k of Object.keys(geo.attributes)) if (!['position', 'normal', 'uv'].includes(k)) geo.deleteAttribute(k);
        const mat = Array.isArray(m.material) ? m.material[0] : m.material;
        (mat as THREE.MeshStandardMaterial).transparent = false;
        const paint = PAINT[id]?.[mat.name];   // untextured models: our own gunmetal / wood colours
        if (paint !== undefined) { const sm = mat as THREE.MeshStandardMaterial; sm.color.setHex(paint); sm.metalness = paint === WOOD ? 0 : 0.6; sm.roughness = paint === WOOD ? 0.7 : 0.4; }
        let l = byMat.get(mat); if (!l) byMat.set(mat, l = []); l.push(geo.index ? geo.toNonIndexed() : geo);
      });
      const grp = new THREE.Group();
      for (const [mat, list] of byMat) {
        const merged = mergeGeometries(list, false);
        if (merged) grp.add(new THREE.Mesh(merged, mat));
      }
      const box = new THREE.Box3().setFromObject(grp), size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
      grp.children.forEach((m) => (m as THREE.Mesh).geometry.translate(-c.x, -c.y, -c.z));
      const inner = new THREE.Group(); inner.add(grp);
      // longest axis -> x
      if (size.z >= size.x && size.z >= size.y) grp.rotation.y = Math.PI / 2;
      else if (size.y >= size.x) grp.rotation.z = Math.PI / 2;
      const L = Math.max(size.x, size.y, size.z);
      inner.scale.setScalar(d.len / L);
      const outer = new THREE.Group(); outer.add(inner);
      guns.set(id, outer);
    } catch (e) { console.warn('gun failed', id, e); }
  }));
}
/** Per-gun fix-ups found by looking at them in game: [flip end-to-end, roll]. */
const FIX: Record<WeaponId, { yaw: number; roll: number }> = {
  pistol: { yaw: 0, roll: 0 }, ak: { yaw: 0, roll: 0 }, sniper: { yaw: 0, roll: 0 }, rpg: { yaw: Math.PI, roll: 0 }, grenade: { yaw: 0, roll: 0 },
  uzi: { yaw: 0, roll: 0 }, shotgun: { yaw: 0, roll: 0 }, m416: { yaw: 0, roll: 0 }, minigun: { yaw: Math.PI, roll: 0 }, sticky: { yaw: 0, roll: 0 },
};

/** A gun for an NPC (barrel along +x, centred). */
export function npcGun(id: 'pistol' | 'ak'): THREE.Object3D {
  const g = guns.get(id);
  const m = g ? g.clone(true) : new THREE.Mesh(new THREE.BoxGeometry(WEAPONS[id].len, 0.08, 0.05), new THREE.MeshStandardMaterial({ color: 0x222222 }));
  m.rotation.set(FIX[id].roll, FIX[id].yaw, 0);
  const o = new THREE.Group(); o.add(m);
  return o;
}

export interface Ctx {
  world: World; effects: Effects; peds: Ped[]; vehicles: Vehicle[];
  /** for finding the visible face a bullet strikes (SurfaceProbe); without it impacts use the collision outline */
  renderer?: THREE.WebGLRenderer;
  sound: { shot(kind: WeaponId): void; spin(on: number): void; boom(dist: number): void; click(): void; pop(): void; magOut(): void; magIn(): void; tink(k?: number): void; equip(cat: string): void; rack(): void; shell(): void;
    impact(mat: string, pan?: number, dist?: number, power?: number): void; casing(hull?: boolean, k?: number): void };
  /** where a sound at (x, y, z) is heard from: pan -1..1 and distance from the listener */
  hear(x: number, y: number, z: number): { pan: number; dist: number };
  onKill(kind: 'ped' | 'cop' | 'vehicle', x: number, z: number): void;
  onShot(x: number, z: number): void;
  hurtPlayer(dmg: number, fromX: number, fromZ: number): void;
  /** a bullet / blast reached the person inside a vehicle */
  hitOccupant(v: Vehicle, dmg: number, head: boolean, x: number, y: number, z: number, dx: number, dz: number): void;
  player: { x: number; y: number; z: number; vehicle: Vehicle | null; human?: { group: THREE.Object3D } };
}

interface Rocket { mesh: THREE.Object3D; x: number; y: number; z: number; vx: number; vy: number; vz: number; t: number }
interface Body { mesh: THREE.Object3D; x: number; y: number; z: number; vx: number; vy: number; vz: number; t: number; spin: number }
/** A sticky bomb: flies like a grenade, sticks to the first car / wall / ground it touches, goes off on K */
interface Sticky extends Body { stuck: boolean; car: Vehicle | null; lx: number; ly: number; lz: number; dh: number }

/** Hand grenade model: ribbed olive body, lever and pin ring. */
function grenadeModel(): THREE.Object3D {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.SphereGeometry(0.035, 12, 10).scale(1.25, 1, 1), new THREE.MeshStandardMaterial({ color: 0x4b5a2c, roughness: 0.7, metalness: 0.1 }));
  const top = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.014, 0.03, 8).rotateZ(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x777777, roughness: 0.4, metalness: 0.8 }));
  top.position.x = 0.048;
  const lever = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.006, 0.014), top.material);
  lever.position.set(0.02, 0.036, 0); lever.rotation.z = -0.25;
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.012, 0.0025, 6, 12), top.material);
  ring.position.set(0.055, 0, 0.018);
  g.add(body, top, lever, ring);
  return g;
}

export class Arsenal {
  current: WeaponId | null = null;
  ammo = Object.fromEntries(ORDER.map((id) => [id, WEAPONS[id].mag])) as Record<WeaponId, number>;
  /** minigun barrels: 0 still .. 1 at full speed (fires only near full speed) */
  spin = 0;
  /** sniper scope field of view, mouse wheel / + - zoom it (degrees) */
  scopeFov = 11;
  private cool = 0;
  gun = new THREE.Group();
  private gunModels = new Map<WeaponId, THREE.Object3D>();
  private rockets: Rocket[] = [];
  private rocketGeo = new THREE.CylinderGeometry(0.05, 0.05, 0.7, 8).rotateZ(Math.PI / 2);
  private rocketMat = new THREE.MeshStandardMaterial({ color: 0x4a5030, roughness: 0.6 });
  shots = 0;

  constructor(private scene: THREE.Scene, private ctx: Ctx) {
    scene.add(this.gun);
    for (const id of ORDER) {
      const g = guns.get(id);
      const m = id === 'grenade' ? grenadeModel() : g ? g.clone(true) : new THREE.Mesh(new THREE.BoxGeometry(WEAPONS[id].len, 0.08, 0.05), new THREE.MeshStandardMaterial({ color: 0x222222 }));
      m.rotation.set(FIX[id].roll, FIX[id].yaw, 0);
      m.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
      m.visible = false;
      this.gun.add(m);
      this.gunModels.set(id, m);
    }
    // the fresh magazine / rocket / grenade the left (or right) hand carries while reloading
    this.handItem.visible = false;
    scene.add(this.handItem);
    const pts = new Float32Array(64 * 3);
    this.arc.geometry.setAttribute('position', new THREE.BufferAttribute(pts, 3));
    this.arc.frustumCulled = false; this.arc.visible = false; this.arc.renderOrder = 5;
    this.ring.rotation.x = -Math.PI / 2; this.ring.visible = false;
    scene.add(this.arc, this.ring);
  }
  private magMat = new THREE.MeshStandardMaterial({ color: 0x1c1c1c, roughness: 0.55, metalness: 0.5 });
  private magGeo: Record<WeaponId, THREE.BufferGeometry> = {
    pistol: new THREE.BoxGeometry(0.025, 0.1, 0.02), ak: new THREE.BoxGeometry(0.06, 0.2, 0.03).translate(0, -0.08, 0),
    sniper: new THREE.BoxGeometry(0.06, 0.08, 0.03), rpg: new THREE.CylinderGeometry(0.05, 0.05, 0.7, 8).rotateZ(Math.PI / 2),
    grenade: new THREE.SphereGeometry(0.035, 8, 6), sticky: new THREE.BoxGeometry(0.12, 0.05, 0.08),
    uzi: new THREE.BoxGeometry(0.025, 0.16, 0.02), shotgun: new THREE.CylinderGeometry(0.011, 0.011, 0.07, 8),
    m416: new THREE.BoxGeometry(0.06, 0.18, 0.03).translate(0, -0.07, 0), minigun: new THREE.BoxGeometry(0.2, 0.16, 0.14),
  };
  private handItem = new THREE.Mesh(this.magGeo.ak, this.magMat);
  private dropped: Body[] = [];
  private nades: Body[] = [];
  private stickies: Sticky[] = [];
  private arc = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.75, depthTest: false }));
  private ring = new THREE.Mesh(new THREE.RingGeometry(0.55, 0.75, 24), new THREE.MeshBasicMaterial({ color: 0xff5040, transparent: true, opacity: 0.6, depthWrite: false }));
  private throwT = 9;
  private reloadStage = 0;

  get def() { return this.current ? WEAPONS[this.current] : null; }

  // ---------------------------------------------------------------- equip / holster / switch
  /** 'draw' = coming out of the holster (or off the back), 'holster' = going away (then `next` comes out) */
  phase: 'ready' | 'draw' | 'holster' = 'ready';
  private phaseT = 0;
  private next: WeaponId | null | undefined = undefined;
  /** where the choice is heading: the weapon being drawn / switched to (null = fists) */
  get target(): WeaponId | null { return this.next !== undefined ? this.next : this.current; }
  get handling(): Handling { return HANDLING[CAT[this.current ?? 'pistol']]; }
  /** 0 = in the holster / slung on the back, 1 = in the hands */
  get drawK() {
    if (!this.current) return 0;
    const h = this.handling;
    return this.phase === 'draw' ? smooth(this.phaseT / h.draw) : this.phase === 'holster' ? 1 - smooth(this.phaseT / h.holster) : 1;
  }
  /** up and able to shoot / aim (the last fifth of a draw counts: the gun is already on target) */
  get ready() { return !!this.current && (this.phase === 'ready' || (this.phase === 'draw' && this.phaseT > this.handling.draw * 0.8)); }
  private showModel() { for (const [k, m] of this.gunModels) m.visible = k === this.current; }

  /** Take out a weapon (null = fists); asking for the one already coming out puts it away. Every change goes
   *  through a holster + draw (weapon-type timing); `instant` skips that (getting into a vehicle, dying). */
  select(id: WeaponId | null, instant = false) {
    if (!instant && id !== null && this.target === id) id = null;
    if (instant) { this.cancelReload(); this.current = id; this.next = undefined; this.phase = 'ready'; this.phaseT = 0; this.showModel(); return; }
    if (id === this.target) return;
    this.cancelReload();
    if (!this.current) {   // empty hands: straight into the draw
      this.current = id; this.next = undefined; this.phase = 'draw'; this.phaseT = 0; this.showModel();
      if (id) this.ctx.sound.equip(CAT[id]);
      return;
    }
    const h = this.handling, k = this.drawK;
    if (id === this.current) {   // changed our mind half way through putting it away: bring it back from there
      this.next = undefined; this.phase = 'draw'; this.phaseT = invSmooth(k) * h.draw;
      return;
    }
    this.next = id;
    if (this.phase !== 'holster') {
      this.phaseT = invSmooth(1 - k) * h.holster; this.phase = 'holster';
      this.ctx.sound.equip(CAT[this.current]);
    }
  }
  cycle(dir: number) {
    const t = this.target, i = t ? WHEEL.indexOf(t) : -1;
    const n = (i + dir + WHEEL.length + 1) % (WHEEL.length + 1);
    this.select(n === WHEEL.length ? null : WHEEL[n]);
  }
  private stepPhase(dt: number) {
    if (!this.current) { this.phase = 'ready'; return; }
    if (this.phase === 'ready') return;
    this.phaseT += dt;
    const h = this.handling;
    if (this.phase === 'holster' && this.phaseT >= h.holster) {
      this.current = this.next ?? null; this.next = undefined; this.phaseT = 0;
      this.phase = this.current ? 'draw' : 'ready';
      for (const m of this.gunModels.values()) m.visible = false;   // place() shows it once it is in the hands
      if (this.current) this.ctx.sound.equip(CAT[this.current]);
    } else if (this.phase === 'draw' && this.phaseT >= h.draw) this.phase = 'ready';
  }

  // ---------------------------------------------------------------- reload
  /** seconds left of the reload in progress (0 = not reloading) */
  reloadT = 0;
  private reloadDur = 0;
  private reloadEmpty = false;
  private shellsTotal = 0; private shellsIn = 0; private racked = false;
  /** hand / gun offsets of an unfinished reload, eased out so a cut-short reload never snaps */
  private rlK = 0; private rlDelta = new THREE.Vector3(); private rlTilt = 0;
  /** 0..1: the gun brought up in front of the chest to reload (it would be awkward down by the leg) */
  reloadCarry = 0;
  reload() {
    const d = this.def, id = this.current;
    if (!d || !id || this.reloadT > 0 || !this.ready || this.ammo[id] >= d.mag) return;
    this.reloadEmpty = this.ammo[id] === 0;
    this.reloadStage = 0; this.racked = false; this.shellsIn = 0;
    if (id === 'shotgun') {
      this.shellsTotal = d.mag - this.ammo[id];
      this.reloadDur = SG.tin + this.shellsTotal * SG.per + (this.reloadEmpty ? SG.pump : 0) + SG.tout;
    } else {
      const m = RMODE[id];
      // a magazine change with a round still in the chamber skips the slide / bolt: quicker
      this.reloadDur = d.reload * ((m === 'grip' || m === 'mag') && !this.reloadEmpty ? 0.86 : 1);
    }
    this.reloadT = this.reloadDur;
  }
  /** Stop a reload part way (weapon change, a shot during a shell reload). Rounds already in stay in; a magazine
   *  that had not reached the gun yet never counted. */
  private cancelReload() { this.reloadT = 0; this.shellsTotal = 0; }
  get reloading() { return this.reloadT > 0; }

  // ---------------------------------------------------------------- recoil
  /** recoil as a damped spring per axis: back (m), up (rad), side (rad), roll (rad) */
  rc = { back: 0, up: 0, side: 0, roll: 0 };
  private rv = { back: 0, up: 0, side: 0, roll: 0 };
  get recoil() { return this.rc.up; }
  private kick(id: WeaponId) {
    const h = HANDLING[CAT[id]], K = KICK[id], m = K.k, w = Math.sqrt(h.stiff) * 2.6, r = () => 0.85 + Math.random() * 0.3;
    this.rv.back += h.back * m * r() * w;
    this.rv.up += h.climb * m * r() * w;
    this.rv.side += ((Math.random() - 0.5) * 2 * K.jitter + K.drift) * h.side * m * w;
    this.rv.roll += (Math.random() - 0.5) * 2 * h.roll * m * w;
    this.buzz = Math.max(this.buzz, K.buzz);
  }
  /** a fast shake in the hands while a heavy gun runs (minigun), 0..1, dies away when it stops */
  buzz = 0;
  /** barrel heat: builds with each shot, cools off (smoke curls off the muzzle while it is hot) */
  heat = 0; private sinceShot = 9; private wispT = 0;
  private stepRecoil(dt: number) {
    const h = this.handling, n = 3, s = dt / n;
    if (this.buzz > 0) {   // minigun: the whole gun hums and judders while it fires
      const b = this.buzz * 0.0035;
      this.rc.up += (Math.random() - 0.4) * b; this.rc.side += (Math.random() - 0.5) * b * 1.4; this.rc.back += (Math.random() - 0.3) * b * 0.6;
      this.buzz = Math.max(0, this.buzz - dt * 6);
    }
    for (const k of ['back', 'up', 'side', 'roll'] as const) {
      for (let i = 0; i < n; i++) { this.rv[k] += (-h.stiff * this.rc[k] - h.damp * this.rv[k]) * s; this.rc[k] += this.rv[k] * s; }
    }
    this.rc.up = Math.min(this.rc.up, 0.5);
  }
  /** pump-action: time since the last shotgun shot (the pump runs back and forward in the gap) */
  private pumpT = 9;
  get pumpK() { const t = this.pumpT; return t > 0.18 && t < 0.6 ? Math.sin(Math.PI * (t - 0.18) / 0.42) : 0; }

  /** Put the gun's centre at `center`, barrel along `gd`; `roll` turns it about the barrel (reloads). The wrist
   *  takes the last part of the recoil (the arms took the rest, see holdPose). */
  private gunDir = new THREE.Vector3(1, 0, 0); private gunRight = new THREE.Vector3(0, 0, 1);
  place(center: THREE.Vector3, gd?: THREE.Vector3, roll = 0) {
    this.gun.visible = !!this.current;
    if (!this.current || !gd) return;
    this.gun.position.copy(center);
    this.showModel();
    const yaw = Math.atan2(gd.z, gd.x), pitch = -Math.asin(Math.max(-1, Math.min(1, gd.y)));
    this.gun.rotation.set(roll + this.rc.roll, -(yaw - this.rc.side * 0.35), -pitch + this.rc.up * 0.35, 'YZX');
    this.gunDir.copy(gd); this.gunRight.set(-Math.sin(yaw), 0, Math.cos(yaw));
    // the grenade leaves the hand when thrown; a new one comes out of the pocket
    if (THROWN(this.current)) this.gunModels.get(this.current!)!.visible = this.throwT > 0.45 && this.ammo[this.current!] > 0 && this.reloadT <= 0;
  }

  /** Where the gun and both hands go, how the hands are turned, how much the left hand is on the gun (lw), the
   *  gun's direction (gd) and roll. shR/shL = shoulder joints, dIn = wanted barrel direction (already lowered /
   *  aimed / swaying), rightIn = barrel right, fwdB = body forward, aimK 0 lowered .. 1 aimed, sprintK 0..1.
   *  Handguns: right hand only while lowered (arm down the side), two-hand grip when aimed. Rifles / shotgun /
   *  sniper: butt in the shoulder pocket, right hand on the grip, left under the fore-end; low ready while
   *  moving, across the chest at a sprint. Minigun at the hip, RPG on the shoulder. */
  holdPose(shR: THREE.Vector3, shL: THREE.Vector3, dIn: THREE.Vector3, rightIn: THREE.Vector3, aimK: number, fwdB: THREE.Vector3, sprintK = 0, reach?: { r: number; l: number }) {
    const id = this.current!, L = WEAPONS[id].len, cat = CAT[id];
    const V = () => new THREE.Vector3(), WUP = new THREE.Vector3(0, 1, 0);
    // recoil: the arms ride up / back / aside with the gun
    const d = dIn.clone(), right = rightIn.clone();
    if (this.rc.up || this.rc.side) {
      d.applyAxisAngle(right, this.rc.up * 0.65).applyAxisAngle(WUP, this.rc.side * 0.65).normalize();
      right.set(-d.z, 0, d.x).normalize();
    }
    const up = V().crossVectors(right, d).normalize();   // up relative to the barrel
    const center = V(), rh = V(), lh = V();
    const back = this.rc.back;
    const chest = V().addVectors(shR, shL).multiplyScalar(0.5);
    let rPalm: THREE.Vector3, lPalm: THREE.Vector3, rDir: THREE.Vector3, lDir: THREE.Vector3, lw = 1;
    if (THROWN(id)) {
      // ready: grenade at the chest; aiming: arm cocked back beside the head; just thrown: arm follows through
      const ready = V().copy(chest).addScaledVector(d, 0.3).addScaledVector(WUP, -0.12).addScaledVector(right, 0.08);
      const cocked = V().copy(shR).addScaledVector(d, -0.16).addScaledVector(WUP, 0.16).addScaledVector(right, 0.1);
      const thrown = V().copy(shR).addScaledVector(d, 0.55).addScaledVector(WUP, -0.12).addScaledVector(right, -0.08);
      const ft = this.throwT < 0.45 ? 1 - smooth(this.throwT / 0.45) : 0;
      rh.copy(ready).lerp(cocked, aimK).lerp(thrown, ft);
      center.copy(rh).addScaledVector(d, 0.03).addScaledVector(WUP, 0.04);
      lh.copy(chest).addScaledVector(d, 0.32 + 0.12 * aimK).addScaledVector(WUP, -0.12 + 0.2 * aimK).addScaledVector(right, -0.12);
      rPalm = right.clone().negate(); rDir = V().copy(d).addScaledVector(WUP, 0.6).normalize();
      lPalm = right.clone(); lDir = V().copy(d).addScaledVector(WUP, 0.3).normalize();
      lw = Math.max(0.35, aimK);
    } else if (cat === 'pistol' || cat === 'smg') {
      // aimed: two-hand grip at arm's length; lowered: right hand only, arm down the side a little bent,
      // muzzle down in front; sprinting: tucked in by the chest
      const aimGrip = V().copy(chest).addScaledVector(d, 0.48 - back).addScaledVector(up, -0.02).addScaledVector(right, 0.03);
      const lowGrip = V().copy(shR).addScaledVector(WUP, -0.46).addScaledVector(fwdB, cat === 'smg' ? 0.26 : 0.2).addScaledVector(right, 0.05);
      const tuck = V().copy(shR).addScaledVector(WUP, -0.32).addScaledVector(fwdB, 0.24).addScaledVector(right, -0.06);
      lowGrip.lerp(tuck, sprintK);
      // reloading: up in front of the chest where both hands can work
      lowGrip.lerp(V().copy(chest).addScaledVector(fwdB, 0.3).addScaledVector(WUP, -0.14).addScaledVector(right, 0.02), smooth(this.reloadCarry));
      const grip = lowGrip.lerp(aimGrip, smooth(aimK));
      center.copy(grip).addScaledVector(d, cat === 'smg' ? 0.06 : 0.03).addScaledVector(up, 0.045);
      rh.copy(grip).addScaledVector(d, -0.07);
      lh.copy(grip).addScaledVector(d, -0.06).addScaledVector(right, -0.045).addScaledVector(up, -0.025);
      rPalm = right.clone().negate(); rDir = V().copy(d).addScaledVector(up, -0.45).normalize();
      lPalm = V().copy(right).addScaledVector(up, 0.3).normalize(); lDir = V().copy(d).addScaledVector(up, -0.5).addScaledVector(right, 0.2).normalize();
      lw = smooth((aimK - 0.25) / 0.6);
    } else if (cat === 'launcher') {
      center.copy(shR).addScaledVector(up, 0.1).addScaledVector(right, -0.04).addScaledVector(d, 0.12 - back);
      rh.copy(center).addScaledVector(d, 0.1).addScaledVector(up, -0.2).addScaledVector(right, 0.02);
      lh.copy(center).addScaledVector(d, 0.3).addScaledVector(up, -0.16).addScaledVector(right, -0.02);
      rPalm = right.clone().negate(); rDir = V().copy(d).addScaledVector(up, -0.6).normalize();
      lPalm = V().copy(right).addScaledVector(up, 0.4).normalize(); lDir = V().copy(d).addScaledVector(up, -0.5).normalize();
    } else {
      // butt in the shoulder pocket (a little in from the shoulder joint), sights up near the eye line.
      // Lowered (low ready): the butt drops under the armpit. Sprinting: across the chest, butt by the right hip.
      // Minigun: carried low at the hip, never shouldered.
      const hip = cat === 'heavy';
      const pocket = V().copy(shR).addScaledVector(right, hip ? 0.02 : -0.07).addScaledVector(up, hip ? -0.42 : -0.03).addScaledVector(d, (hip ? 0.12 : 0.02) - back);
      if (!hip) {
        pocket.addScaledVector(WUP, -0.08 * (1 - aimK) * (1 - this.reloadCarry)).addScaledVector(right, 0.03 * (1 - aimK));
        if (sprintK > 0) pocket.lerp(V().copy(shR).addScaledVector(WUP, -0.4).addScaledVector(fwdB, 0.16).addScaledVector(right, -0.03), sprintK);
      }
      center.copy(pocket).addScaledVector(d, L * (hip ? 0.38 : 0.5)).addScaledVector(up, hip ? 0.02 : -0.035);
      const gripAt = cat === 'sniper' ? 0.36 : hip ? 0.1 : 0.28, foreAt = cat === 'sniper' ? 0.58 : hip ? 0.42 : cat === 'shotgun' ? 0.56 : 0.5;
      rh.copy(pocket).addScaledVector(d, gripAt - 0.05).addScaledVector(up, -0.08).addScaledVector(right, 0.01);
      lh.copy(pocket).addScaledVector(d, foreAt - 0.07 - (cat === 'shotgun' ? this.pumpK * 0.1 : 0)).addScaledVector(up, -0.025).addScaledVector(right, -0.04);
      rPalm = right.clone().negate(); rDir = V().copy(d).addScaledVector(up, -0.7).normalize();
      lPalm = V().copy(up).addScaledVector(right, 0.5).normalize(); lDir = V().copy(d).addScaledVector(right, 0.55).normalize();
    }

    // ---- reload: weapon-type hand work; the ammo counts the moment the hand gets the rounds into the gun
    this.handItem.visible = false;
    let tilt = 0;
    if (this.reloadT > 0 && !THROWN(id)) {
      const el = this.reloadDur - this.reloadT, home = lh.clone(), mode = RMODE[id];
      const belt = V().copy(shL).addScaledVector(WUP, -0.55).addScaledVector(fwdB, 0.1).addScaledVector(right, 0.06);
      const item = (at: THREE.Vector3, geo: THREE.BufferGeometry, along = false) => {
        this.handItem.geometry = geo;
        this.handItem.position.copy(at).addScaledVector(WUP, along ? 0 : 0.05);
        this.handItem.rotation.set(0, -Math.atan2(d.z, d.x), 0);
        this.handItem.visible = true;
      };
      if (id === 'shotgun') {
        // gun rolled to show the loading port; one shell at a time from the belt; pump to chamber if it was empty
        const port = V().copy(center).addScaledVector(up, -0.07).addScaledVector(d, -L * 0.12), n = this.shellsTotal;
        const loadEnd = SG.tin + n * SG.per;
        if (el < SG.tin) lh.copy(home).lerp(port, smooth(el / SG.tin));
        else if (el < loadEnd) {
          const i = Math.floor((el - SG.tin) / SG.per), u = (el - SG.tin - i * SG.per) / SG.per;
          if (u < 0.45) lh.copy(port).lerp(belt, smooth(u / 0.45)); else lh.copy(belt).lerp(port, smooth((u - 0.45) / 0.4));
          if (u > 0.3 && u < 0.85) item(lh, this.magGeo.shotgun);
        } else {
          const e2 = el - loadEnd;
          if (this.reloadEmpty && e2 < SG.pump) {
            const u = e2 / SG.pump, pumpBack = V().copy(home).addScaledVector(d, -0.1);
            if (u < 0.35) lh.copy(port).lerp(home, smooth(u / 0.35));
            else if (u < 0.6) lh.copy(home).lerp(pumpBack, smooth((u - 0.35) / 0.25));
            else lh.copy(pumpBack).lerp(home, smooth((u - 0.6) / 0.4));
          } else if (!this.reloadEmpty) lh.copy(port).lerp(home, smooth(e2 / SG.tout));
        }
        tilt = win(el, 0.04, loadEnd, 0.18) * 0.55;
      } else {
        const f = el / WEAPONS[id].reload, full = this.reloadEmpty;
        let kf: [number, THREE.Vector3][];
        let itemFrom = 0.38, itemTo = 0.64, along = false;
        if (mode === 'grip') {
          const well = V().copy(rh).addScaledVector(up, -0.1).addScaledVector(d, 0.02);
          const slide = V().copy(center).addScaledVector(up, 0.05).addScaledVector(d, -0.02).addScaledVector(right, -0.02);
          kf = [[0, home], [0.14, well], [0.4, belt], [0.62, well]];
          if (full) kf.push([0.72, slide], [0.8, V().copy(slide).addScaledVector(d, -0.05)], [1, home]); else kf.push([0.86, home]);
          itemTo = 0.62; tilt = win(f, 0.03, full ? 0.9 : 0.78) * 0.4;
        } else if (mode === 'mag') {
          const well = V().copy(center).addScaledVector(up, -0.11).addScaledVector(d, L * 0.02);
          const bolt = id === 'm416' ? V().copy(center).addScaledVector(up, 0.07).addScaledVector(d, -L * 0.22)
            : V().copy(center).addScaledVector(right, 0.05).addScaledVector(up, 0.03).addScaledVector(d, id === 'sniper' ? -L * 0.05 : L * 0.08);
          kf = [[0, home], [0.16, well], [0.42, belt], [0.64, well]];
          if (full) kf.push([0.74, bolt], [0.82, V().copy(bolt).addScaledVector(d, -0.07)], [1, home]); else kf.push([0.86, home]);
          tilt = win(f, 0.03, full ? 0.9 : 0.78) * 0.55;
        } else if (mode === 'box') {
          const box = V().copy(center).addScaledVector(right, -0.13).addScaledVector(up, -0.1).addScaledVector(d, -0.05);
          kf = [[0, home], [0.2, box], [0.48, V().copy(belt).addScaledVector(WUP, -0.05)], [0.74, box], [1, home]];
          itemFrom = 0.46; itemTo = 0.74; tilt = win(f, 0.05, 0.85) * 0.12;
        } else {   // tube: a fresh rocket from over the shoulder into the front of the tube
          const over = V().copy(shR).addScaledVector(WUP, 0.12).addScaledVector(fwdB, -0.28).addScaledVector(right, 0.05);
          const front = V().copy(center).addScaledVector(d, L * 0.5 + 0.1).addScaledVector(up, 0.02);
          kf = [[0, home], [0.3, over], [0.7, front], [1, home]];
          itemFrom = 0.28; itemTo = 0.7; along = true;
        }
        lh.copy(path(f, kf));
        if (f > itemFrom && f < itemTo) item(lh, this.magGeo[id], along);
      }
      this.rlDelta.copy(lh).sub(home); this.rlTilt = tilt; this.rlK = 1;
      lPalm = V().copy(up).addScaledVector(right, 0.3).normalize();
      lw = 1;   // handguns: the left hand works the reload even when lowered
    } else if (this.rlK > 0) {   // cut short: the hand eases back instead of jumping
      lh.addScaledVector(this.rlDelta, this.rlK); tilt = this.rlTilt * this.rlK;
      lw = Math.max(lw, this.rlK);
    }

    // ---- draw / holster: hip holster (handguns, grenades) or slung across the back (long guns), along an arc
    // through the front of the chest; the hands stay on the gun the whole way, the left hand joins late
    const k = this.drawK;
    const gd = d.clone();
    if (k < 0.999) {
      const slung = cat !== 'pistol' && cat !== 'smg' && cat !== 'thrown';
      const anchor = slung
        ? V().copy(shR).addScaledVector(WUP, 0.02).addScaledVector(fwdB, -0.2).addScaledVector(right, -0.12)
        : V().copy(shR).addScaledVector(WUP, -0.6).addScaledVector(right, 0.07).addScaledVector(fwdB, -0.02);
      const aDir = slung ? V().copy(WUP).multiplyScalar(-0.75).addScaledVector(right, -0.6).addScaledVector(fwdB, -0.2).normalize()
        : V().set(0, -1, 0).addScaledVector(fwdB, 0.15).normalize();
      const front = V().copy(chest).addScaledVector(fwdB, 0.28).addScaledVector(WUP, slung ? 0.05 : -0.12);
      const p1 = V().copy(anchor).lerp(front, k), p2 = V().copy(front).lerp(center, k);
      const nc = p1.lerp(p2, k);
      gd.copy(aDir).lerp(d, smooth((k - 0.15) / 0.85)).normalize();
      const q = new THREE.Quaternion().setFromUnitVectors(d, gd);
      const moveHand = (hp: THREE.Vector3) => hp.sub(center).applyQuaternion(q).add(nc);
      moveHand(rh); moveHand(lh);
      for (const v of [rPalm, lPalm, rDir, lDir]) v.applyQuaternion(q);
      center.copy(nc);
      if (cat !== 'thrown') lw *= smooth((k - 0.5) / 0.4);
    }
    // ---- arm's length: the hands never fall short of the gun. Right hand: the whole gun comes in towards the
    // shoulder. Left hand: handguns bring the two-hand grip in a little, long guns slide the support hand back
    // along the handguard; anything else (the reload pouch) is pulled in to arm's length.
    if (reach) {
      const R = reach.r * 0.97, Lr = reach.l * 0.97;
      let ex = rh.distanceTo(shR) - R;
      if (ex > 0) { const m = V().copy(shR).sub(rh).normalize().multiplyScalar(ex); center.add(m); rh.add(m); lh.add(m); }
      ex = lh.distanceTo(shL) - Lr;
      if (ex > 0 && lw > 0.01) {
        if ((cat === 'pistol' || cat === 'smg') && this.reloadT <= 0) {
          const m = V().copy(gd).multiplyScalar(-Math.min(0.2, ex * 1.15)); center.add(m); rh.add(m); lh.add(m);
        } else if (this.reloadT <= 0 && cat !== 'thrown') {
          const w = V().copy(lh).sub(shL), b = w.dot(gd), c = w.lengthSq() - Lr * Lr, disc = b * b - c;
          const t = disc >= 0 ? b - Math.sqrt(disc) : b;
          lh.addScaledVector(gd, -Math.min(Math.max(0, t), 0.4));
        }
        ex = lh.distanceTo(shL) - Lr;
        if (ex > 0) lh.sub(shL).multiplyScalar(Lr / lh.length()).add(shL);
      }
    }
    return { center, rh, lh, rPalm, lPalm, rDir, lDir, lw, gd, roll: tilt };
  }
  muzzle(out: THREE.Vector3) {
    const d = this.def!; const e = this.gun.matrixWorld.elements;
    return out.set(e[12] + e[0] * d.len * 0.5, e[13] + e[1] * d.len * 0.5, e[14] + e[2] * d.len * 0.5);
  }

  /** Per frame. `ray` = camera ray through the crosshair. */
  update(dt: number, fireHeld: boolean, firePressed: boolean, aiming: boolean, ray: THREE.Ray) {
    this.cool -= dt;
    this.stepPhase(dt);
    this.stepRecoil(dt);
    if (this.reloadT <= 0) this.rlK = Math.max(0, this.rlK - dt * 7);
    const carry = this.reloadT > 0 && !!this.current && !THROWN(this.current) && CAT[this.current] !== 'heavy' && CAT[this.current] !== 'launcher';
    this.reloadCarry += ((carry ? 1 : 0) - this.reloadCarry) * Math.min(1, dt * 9);
    const pt0 = this.pumpT; this.pumpT += dt;
    if (this.current === 'shotgun' && pt0 < 0.32 && this.pumpT >= 0.32) { this.ctx.sound.rack(); this.eject(true); }
    this.updateRockets(dt);
    this.updateBodies(dt);
    this.sinceShot += dt;
    this.heat = Math.max(0, this.heat - dt * (0.12 + this.heat * 0.15));
    // a hot barrel smokes once you stop shooting
    if (this.heat > 0.25 && this.sinceShot > 0.15 && this.current && this.gun.visible && !THROWN(this.current)) {
      this.wispT -= dt;
      if (this.wispT <= 0) {
        this.wispT = 0.05 + 0.12 / this.heat;
        this.gun.updateMatrixWorld(true);
        const m = this.muzzle(new THREE.Vector3());
        this.ctx.effects.wisp(m.x, m.y, m.z, this.heat);
      }
    }
    this.updateStickies(dt);
    this.throwT += dt;
    const id = this.current;
    this.arc.visible = this.ring.visible = false;
    // minigun barrels wind up while the trigger is held, run down when let go
    const spinning = id === 'minigun' && fireHeld && this.reloadT <= 0 && this.ready;
    this.spin = Math.max(0, Math.min(1, this.spin + (spinning ? dt / WEAPONS.minigun.spinUp! : -dt / 0.9)));
    this.ctx.sound.spin(id === 'minigun' ? this.spin : 0);
    if (!id) return;
    const d = WEAPONS[id];
    if (this.reloadT > 0) {
      // a shell-by-shell reload stops as soon as you fire (with at least one shell in)
      if (id === 'shotgun' && firePressed && this.ammo[id] > 0) this.cancelReload();
      else {
        this.reloadT -= dt;
        const el = this.reloadDur - this.reloadT;
        if (id === 'shotgun') {
          const n = Math.max(0, Math.min(this.shellsTotal, Math.floor((el - SG.tin) / SG.per - 0.85) + 1));
          while (this.shellsIn < n) { this.shellsIn++; this.ammo[id] = Math.min(d.mag, this.ammo[id] + 1); this.ctx.sound.shell(); }
          if (this.reloadEmpty && !this.racked && el > SG.tin + this.shellsTotal * SG.per + SG.pump * 0.55) { this.racked = true; this.ctx.sound.rack(); this.eject(true); }
        } else {
          const f = el / d.reload, E = REVENTS[RMODE[id]];
          if (this.reloadStage === 0 && f > E.out) { this.reloadStage = 1; if (E.out < 1) { this.dropMag(id); this.ctx.sound.magOut(); } }
          if (this.reloadStage === 1 && f > E.commit) { this.reloadStage = 2; this.ammo[id] = d.mag; if (E.commit < 1) this.ctx.sound.magIn(); }
          if (this.reloadStage === 2 && this.reloadEmpty && E.rack < 1 && f > E.rack) { this.reloadStage = 3; this.ctx.sound.rack(); }
        }
        if (this.reloadT <= 0) { if (id !== 'shotgun') this.ammo[id] = d.mag; this.reloadT = 0; }
        return;
      }
    }
    if (!this.ready) return;
    if (THROWN(id) && aiming) this.previewArc(ray);
    const want = d.auto ? fireHeld : firePressed;
    if (!want || this.cool > 0) return;
    if (id === 'minigun' && this.spin < 0.95) return;
    if (this.ammo[id] <= 0) { this.ctx.sound.click(); this.cool = 0.3; this.reload(); return; }
    this.cool = d.rate;
    this.ammo[id]--;
    this.shots++;
    this.sinceShot = 0; this.heat = Math.min(1.5, this.heat + (HEAT[id] ?? 0));
    if (THROWN(id)) { this.throwNade(ray, id === 'sticky'); if (this.ammo[id] <= 0) this.reload(); return; }
    this.kick(id);
    if (id === 'shotgun' && this.ammo[id] > 0) this.pumpT = 0;
    this.gun.updateMatrixWorld(true);
    const mz = this.muzzle(new THREE.Vector3());
    // the shotgun's spread stays wide even when aimed (it is a cone of pellets)
    const sp = d.spread * (id === 'shotgun' ? 1 : aiming ? 0.35 : 0.9);
    const aimDir = () => {
      const v = ray.direction.clone();
      v.x += (Math.random() - 0.5) * sp * 2; v.y += (Math.random() - 0.5) * sp * 2; v.z += (Math.random() - 0.5) * sp * 2;
      return v.normalize();
    };
    const dir = aimDir();
    this.ctx.sound.shot(id);
    this.ctx.onShot(this.ctx.player.x, this.ctx.player.z);
    if (id === 'rpg') {
      // aim point from the camera ray, rocket flies from the muzzle to it
      const hit = this.trace(ray.origin, dir, d.range, false);
      const tgt = ray.origin.clone().addScaledVector(dir, hit.dist);
      const v = tgt.sub(mz).normalize().multiplyScalar(55);
      const mesh = new THREE.Mesh(this.rocketGeo, this.rocketMat);
      this.scene.add(mesh);
      this.rockets.push({ mesh, x: mz.x, y: mz.y, z: mz.z, vx: v.x, vy: v.y, vz: v.z, t: 0 });
      this.ctx.effects.muzzle(mz.x, mz.y, mz.z, v.x / 55, v.y / 55, v.z / 55, 'rpg');
      this.ammo[id] = 0; this.reload();
      return;
    }
    this.ctx.effects.muzzle(mz.x, mz.y, mz.z, dir.x, dir.y, dir.z, id);
    // spent brass out of the ejection port (the shotgun throws its hull out when it is pumped)
    if (id !== 'shotgun' && (id !== 'minigun' || this.shots % 3 === 0)) this.eject(false);
    const n = d.pellets ?? 1;
    for (let i = 0; i < n; i++) this.bullet(id, mz, ray.origin, i ? aimDir() : dir, id === 'minigun' ? this.shots % 2 === 0 : i === 0 || i % 3 === 0, i === 0);
  }

  private casings: Body[] = [];
  private brassGeo = new THREE.CylinderGeometry(0.0045, 0.0045, 0.022, 6).rotateZ(Math.PI / 2);
  private hullGeo = new THREE.CylinderGeometry(0.0095, 0.0095, 0.06, 8).rotateZ(Math.PI / 2);
  private brassMat = new THREE.MeshStandardMaterial({ color: 0xc9a046, metalness: 0.85, roughness: 0.3 });
  private hullMat = new THREE.MeshStandardMaterial({ color: 0xa3241e, roughness: 0.6 });
  /** spent cases: a fixed pool of meshes, the oldest one is picked up and reused (no new objects while firing) */
  private casePool: THREE.Mesh[] = [];
  private eject(hull: boolean) {
    if (!this.gun.visible) return;
    let mesh: THREE.Mesh;
    if (this.casings.length >= 36) { mesh = this.casings.shift()!.mesh as THREE.Mesh; }
    else if (this.casePool.length) mesh = this.casePool.pop()!;
    else { mesh = new THREE.Mesh(this.brassGeo, this.brassMat); mesh.castShadow = false; this.scene.add(mesh); }
    mesh.geometry = hull ? this.hullGeo : this.brassGeo; mesh.material = hull ? this.hullMat : this.brassMat; mesh.visible = true;
    mesh.userData.hull = hull; mesh.userData.bounces = 0;
    const p = this.gun.position, d = this.gunDir, r = this.gunRight, s = 1.4 + Math.random() * 1.2;
    this.casings.push({ mesh, x: p.x + r.x * 0.03, y: p.y + 0.04, z: p.z + r.z * 0.03,
      vx: r.x * s - d.x * 0.3 + (Math.random() - 0.5) * 0.4, vy: 1.3 + Math.random(), vz: r.z * s - d.z * 0.3 + (Math.random() - 0.5) * 0.4, t: 0, spin: 18 + Math.random() * 10 });
  }

  /** One bullet / pellet from the crosshair ray: people, vehicles (paint, glass, tyres, driver), walls, posts,
   *  trees and the ground, each with its own impact (from the exact point it struck). `loud` = play the impact
   *  sound (one per shot: nine shotgun pellets would be a rattle). */
  private bullet(id: WeaponId, mz: THREE.Vector3, origin: THREE.Vector3, dir: THREE.Vector3, tracer: boolean, loud = true) {
    const d = WEAPONS[id], ray = { origin };
    const hit = this.trace(ray.origin, dir, d.range, true);
    const hp = ray.origin.clone().addScaledVector(dir, hit.dist);
    if (tracer) this.ctx.effects.tracer(mz.x, mz.y, mz.z, hp.x, hp.y, hp.z, TRACE[id] ?? 1);
    const fx = this.ctx.effects, pow = HITPOW[id] ?? 1;
    const hx = dir.x, hz = dir.z, hl = Math.hypot(hx, hz) || 1;
    // shotgun pellets lose punch with distance (deadly close up, weak across the road)
    const fall = id === 'shotgun' ? Math.max(0.25, 1 - hit.dist / d.range) : 1;
    const dmg = d.dmg * IMPACT * fall;
    const sfx = (mat: Surface) => { if (!loud) return; const h = this.ctx.hear(hp.x, hp.y, hp.z); this.ctx.sound.impact(mat, h.pan, h.dist, pow); };
    if (hit.ped) {
      const p = hit.ped;
      fx.blood(hp.x, hp.y, hp.z, hx / hl, hz / hl, id === 'sniper' ? 3 : id === 'shotgun' ? 0.6 : 1);
      const head = hp.y - p.y > 1.45;
      if (p.damage(head ? dmg * 3 : dmg, hx / hl, hz / hl, Math.min(PUSH_CAP, (d.push ?? 1.5) * IMPACT) * fall)) {
        fx.pool(p.x + hx / hl * 0.6, p.z + hz / hl * 0.6, p.y);
        this.ctx.onKill(p.cop ? 'cop' : 'ped', p.x, p.z);
      }
    } else if (hit.veh) {
      const v = hit.veh;
      // bullet holes in the paint, cracked then smashed windows
      const bh = v.bulletHit(ray.origin, dir);
      const glass = bh === 'glass' || bh === 'smash';
      // low shot near a corner: the tyre bursts
      const tyre = hp.y - v.y < 0.75 && v.puncture(hp.x, hp.z);
      const n = this.carNormal(v, hp, dir);
      fx.hit(hp.x, hp.y, hp.z, n.x, n.y, n.z, dir.x, dir.y, dir.z, glass ? 'glass' : tyre ? 'tyre' : 'metal', pow, false);
      sfx(glass ? 'glass' : tyre ? 'tyre' : 'metal');
      if (tyre) this.ctx.sound.pop();
      if (glass) { fx.glass(hp.x, hp.y, hp.z, bh === 'smash' ? 2 : 0.6); this.ctx.sound.tink(bh === 'smash' ? 1 : 0.6); }
      // heavy rounds rock the car with the hit (the sniper hardest)
      const shove = id === 'sniper' ? 1.4 : id === 'shotgun' ? 0.35 * fall : id === 'minigun' ? 0.12 : 0;
      if (shove && (!v.ai || v.driver !== 'ai')) v.launch(hx / hl * shove, shove * 0.3, hz / hl * shove, shove * 0.2);
      this.damageVehicle(v, dmg * (id === 'sniper' ? 1.4 : 1));
      // ...and on through the window or the door into whoever is driving
      const occ = v.occupantHit(ray.origin, dir);
      const pen = bh === 'body' ? (id === 'sniper' || id === 'minigun' ? 1 : id === 'ak' || id === 'm416' ? 0.75 : 0.45) : 1;   // glass / open side: always
      if (occ && occ.t < hit.dist + 3.2 && Math.random() < pen) {
        const op = ray.origin.clone().addScaledVector(dir, occ.t);
        this.ctx.hitOccupant(v, dmg, occ.head, op.x, op.y, op.z, hx / hl, hz / hl);
      }
    } else if (hit.dist < d.range) {
      const mat = hit.mat ?? 'concrete', n = hit.n ?? new THREE.Vector3(0, 1, 0);
      const strike = (dist: number) => {
        const p = ray.origin.clone().addScaledVector(dir, dist);
        fx.hit(p.x, p.y, p.z, n.x, n.y, n.z, dir.x, dir.y, dir.z, mat, pow);
        if (loud) { const h = this.ctx.hear(p.x, p.y, p.z); this.ctx.sound.impact(mat, h.pan, h.dist, pow); }
      };
      // walls / trunks: the hole and the dust go on the face you can see (its outline can be a little off)
      const probe = hit.solid ? this.surfaceProbe() : null;
      if (probe) probe.find(ray.origin, dir, hit.dist, strike); else strike(hit.dist);
    }
  }
  private probe: SurfaceProbe | null | undefined;
  /** prepare the impact depth check's shaders (called once during loading) */
  warmProbe() { try { this.surfaceProbe()?.warm(); } catch { /* not worth stopping the load for */ } }
  private surfaceProbe() {
    if (this.probe === undefined) {
      const r = this.ctx.renderer;
      this.probe = r ? new SurfaceProbe(r, this.scene, () => {
        // our own effects, the shooter, the gun in his hands and the car he is shooting from
        const out: THREE.Object3D[] = [...this.ctx.effects.own, this.gun], pl = this.ctx.player;
        if (pl.human) out.push(pl.human.group);
        if (pl.vehicle) out.push(pl.vehicle.group);
        return out;
      }) : null;
    }
    return this.probe;
  }
  /** Rough outward normal of a car body where a bullet struck it (from the car's middle, flattened). */
  private carNormal(v: Vehicle, p: THREE.Vector3, dir: THREE.Vector3) {
    const n = new THREE.Vector3(p.x - v.x, (p.y - v.y - 0.9) * 0.6, p.z - v.z);
    if (n.lengthSq() < 1e-4 || n.dot(dir) > 0) n.set(-dir.x, 0.2, -dir.z);
    return n.normalize();
  }

  /** K: every sticky bomb out there goes off (one stuck to a car wrecks it). */
  detonate() {
    if (!this.stickies.length) return false;
    for (const b of this.stickies) {
      this.scene.remove(b.mesh);
      if (b.car && !b.car.wrecked && !b.car.dead) this.blowUp(b.car);
      else this.explode(b.x, b.y, b.z, 1.05);
    }
    this.stickies = [];
    return true;
  }
  get stickyCount() { return this.stickies.length; }

  private updateStickies(dt: number) {
    for (const b of this.stickies) {
      b.t += dt;
      if (b.car) {
        if (b.car.dead || b.car.wrecked) { b.car = null; b.stuck = false; b.vx = b.vz = 0; b.vy = 0; }
        else {   // rides along on the car (its spot in the car's own frame)
          const v = b.car, c = Math.cos(v.h), s = Math.sin(v.h);
          b.x = v.x + c * b.lx - s * b.lz; b.z = v.z + s * b.lx + c * b.lz; b.y = v.y + b.ly;
          b.mesh.position.set(b.x, b.y, b.z); b.mesh.rotation.y = -(v.h + b.dh);
          continue;
        }
      }
      if (b.stuck) continue;
      // in flight: the first car it touches catches it
      for (const v of this.ctx.vehicles) {
        if (v.dead || v.wrecked || v === this.ctx.player.vehicle || Math.abs(v.x - b.x) > 5 || Math.abs(v.z - b.z) > 5) continue;
        const c = Math.cos(v.h), s = Math.sin(v.h), dx = b.x - v.x, dz = b.z - v.z;
        const lx = dx * c + dz * s, lz = -dx * s + dz * c, top = v.y + ((v.group.children[0]?.userData.height as number | undefined) ?? 1.5);
        if (Math.abs(lx) < v.halfL + 0.1 && Math.abs(lz) < v.halfW + 0.1 && b.y < top + 0.1 && b.y > v.y) {
          b.car = v; b.stuck = true; b.lx = lx; b.lz = lz; b.ly = Math.min(b.y - v.y, top - v.y); b.dh = 0;
          this.ctx.sound.tink(0.5);
          break;
        }
      }
      if (b.car) continue;
      const before = Math.hypot(b.vx, b.vy, b.vz);
      for (let k = 0; k < 3; k++) {
        const hit = this.stepBody(b, dt / 3, false);
        if (hit > 0.5 || (b.vy === 0 && before > 0)) { b.stuck = true; b.vx = b.vy = b.vz = 0; this.ctx.sound.tink(0.4); break; }
      }
      b.mesh.position.set(b.x, b.y, b.z);
      if (!b.stuck) b.mesh.rotation.z -= b.spin * dt;
    }
  }

  /** Blow a vehicle up now (the crash limit was passed). */
  blowUp(v: Vehicle) {
    if (v.wrecked) return;
    v.wreck();
    v.driver = null;
    this.explode(v.x, v.y, v.z, v.type === 'bus' || v.type === 'truck' ? 1.4 : 1);
    this.ctx.onKill(v.type === 'police' ? 'cop' : 'vehicle', v.x, v.z);
  }

  damageVehicle(v: Vehicle, dmg: number) {
    if (v.wrecked) return;
    v.hp -= dmg * (v.driver === 'player' ? 0.35 : 0.5);   // tougher cars: they take a beating before catching fire
    if (v.hp <= 0 && v.burnT < 0) v.burnT = 0;
  }

  /** Ray march against people, vehicles, buildings, posts / trees and the ground. Also says what the bullet
   *  struck (material) and the surface normal there, for the impact. */
  trace(o: THREE.Vector3, d: THREE.Vector3, range: number, hitPeople: boolean): { dist: number; ped?: Ped; veh?: Vehicle; mat?: Surface; n?: THREE.Vector3; solid?: boolean } {
    let best = range; let ped: Ped | undefined; let veh: Vehicle | undefined;
    const w = this.ctx.world;
    let ground = false;
    if (d.y < -1e-4) {   // ground: the plane first, then the real surface height there (kerbs, footpaths, floors)
      let t = o.y / -d.y;
      for (let k = 0; k < 2; k++) { const gy = w.groundAt(o.x + d.x * t, o.z + d.z * t); t = (o.y - gy) / -d.y; }
      if (t < best) { best = t; ground = true; }
    }
    if (hitPeople) for (const p of this.ctx.peds) {
      if (p.killed || !p.human.group.visible) continue;
      const t = rayVsUpright(o, d, p.x, p.y + (p.down > 0 ? 0 : 0.1), p.y + (p.down > 0 ? 0.4 : 1.8), p.z, 0.32);
      if (t >= 0 && t < best) { best = t; ped = p; veh = undefined; ground = false; }
    }
    for (const v of this.ctx.vehicles) {
      if (v.dead || v === this.ctx.player.vehicle) continue;
      if (Math.abs(v.x - o.x) > best + 10 || Math.abs(v.z - o.z) > best + 10) continue;
      const h = v.type === 'bus' ? 3.1 : v.type === 'truck' ? 2.8 : v.type === 'bike' ? 1.2 : 1.6;
      for (const c of v.circles()) {
        const t = rayVsUpright(o, d, c.x, v.y, v.y + h, c.z, c.r * 0.9);
        if (t >= 0 && t < best) { best = t; veh = v; ped = undefined; ground = false; }
      }
    }
    // buildings, pillars, posts, trees: march in 1.5 m steps (solids are walls up to ~25 m), then home in on the face
    let solid: Solid | null = null;
    for (let t = 1; t < best; t += 1.5) {
      const x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t;
      if (y > 25) { if (d.y > 0) break; continue; }
      if (w.solidAt(x, z, 0)) {
        let a = Math.max(0, t - 1.5), b = t;
        for (let k = 0; k < 7; k++) { const m = (a + b) / 2; if (w.solidAt(o.x + d.x * m, o.z + d.z * m, 0)) b = m; else a = m; }
        if (b < best) { best = b; ped = undefined; veh = undefined; ground = false; solid = w.solidHere(o.x + d.x * (b + 0.02), o.z + d.z * (b + 0.02), 0); }
        break;
      }
    }
    if (ped || veh || best >= range) return { dist: best, ped, veh };
    const x = o.x + d.x * best, z = o.z + d.z * best;
    if (ground) {
      const s = w.surfaceAt(x, z, o.y + d.y * best);
      const mat: Surface = s === 'road' ? 'asphalt' : s === 'path' || w.groundAt(x, z) > 0.02 ? 'concrete' : 'soil';
      return { dist: best, mat, n: new THREE.Vector3(0, 1, 0) };
    }
    // a wall / post / trunk: the normal from its shape (round things from their centre, walls from the nearest edge)
    const n = new THREE.Vector3(-d.x, 0, -d.z);
    let mat: Surface = 'concrete';
    if (solid?.kind === 'circle') {
      n.set(x - solid.x, 0, z - solid.z);
      mat = solid.mat === 'wood' ? 'wood' : solid.mat === 'metal' ? 'metal' : 'concrete';
    } else if (solid) {
      let bd = Infinity;
      for (let i = 0; i < solid.pts.length; i++) {
        const A = solid.pts[i], B = solid.pts[(i + 1) % solid.pts.length], ex = B[0] - A[0], ez = B[1] - A[1], L = Math.hypot(ex, ez) || 1;
        const u = Math.max(0, Math.min(1, ((x - A[0]) * ex + (z - A[1]) * ez) / (L * L)));
        const dd = Math.hypot(x - A[0] - ex * u, z - A[1] - ez * u);
        if (dd < bd) { bd = dd; n.set(ez / L, 0, -ex / L); }
      }
      if (n.x * d.x + n.z * d.z > 0) n.negate();   // facing the shooter
    }
    if (n.lengthSq() < 1e-6) n.set(-d.x, 0, -d.z);
    return { dist: best, mat, n: n.normalize(), solid: true };
  }

  /** Throw speed: along the crosshair, lobbed up a little. */
  private throwVel(ray: THREE.Ray) {
    const d = ray.direction, k = 15 + Math.max(0, d.y) * 4;
    return new THREE.Vector3(d.x * k, d.y * k + 4.2, d.z * k);
  }
  private handPos() { return this.gun.position.clone(); }

  /** One physics step for a thrown grenade / dropped magazine: gravity, walls, ground, cars. Returns bounce speed. */
  private stepBody(b: Body, dt: number, cars: boolean): number {
    const w = this.ctx.world;
    b.vy -= 9.8 * dt;
    let nx = b.x + b.vx * dt, nz = b.z + b.vz * dt, ny = b.y + b.vy * dt, hit = 0;
    if (ny < 22 && w.solidAt(nx, nz, 0.05)) {
      const sx = w.solidAt(nx, b.z, 0.05), sz = w.solidAt(b.x, nz, 0.05);
      hit = Math.hypot(b.vx, b.vz);
      if (sx || !sz) b.vx *= -0.4;
      if (sz || !sx) b.vz *= -0.4;
      nx = b.x; nz = b.z;
    }
    if (cars) for (const v of this.ctx.vehicles) {
      if (v.dead || Math.abs(v.x - nx) > 4 || Math.abs(v.z - nz) > 4 || ny > v.y + 1.5) continue;
      for (const c of v.circles()) {
        const dx = nx - c.x, dz = nz - c.z, dd = Math.hypot(dx, dz);
        if (dd >= c.r || dd < 1e-3) continue;
        const ux = dx / dd, uz = dz / dd, vn = (b.vx - v.vx) * ux + (b.vz - v.vz) * uz;
        if (vn < 0) { b.vx -= 1.5 * vn * ux; b.vz -= 1.5 * vn * uz; hit = Math.max(hit, -vn); }
        nx = c.x + ux * c.r; nz = c.z + uz * c.r;
      }
    }
    const gy = w.heightAt(nx, nz, b.y) + 0.04;
    if (ny < gy) {
      ny = gy;
      if (b.vy < -1.5) hit = Math.max(hit, -b.vy);
      b.vy = b.vy < -1.5 ? -b.vy * 0.33 : 0;
      b.vx *= 0.65; b.vz *= 0.65;
      b.spin *= 0.6;
    }
    if (b.vy === 0 && ny <= gy + 1e-3) { const f = Math.max(0, 1 - 3 * dt); b.vx *= f; b.vz *= f; }
    b.x = nx; b.y = ny; b.z = nz;
    return hit;
  }

  private throwNade(ray: THREE.Ray, sticky = false) {
    const p = this.handPos(), v = this.throwVel(ray);
    const g = guns.get('sticky');
    const mesh = sticky ? (g ? g.clone(true) : new THREE.Mesh(this.magGeo.sticky, this.magMat)) : grenadeModel();
    mesh.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
    this.scene.add(mesh);
    if (sticky) {
      this.stickies.push({ mesh, x: p.x, y: p.y, z: p.z, vx: v.x, vy: v.y, vz: v.z, t: 0, spin: 7, stuck: false, car: null, lx: 0, ly: 0, lz: 0, dh: 0 });
      if (this.stickies.length > 8) { const o = this.stickies.shift()!; this.scene.remove(o.mesh); }
    } else this.nades.push({ mesh, x: p.x, y: p.y, z: p.z, vx: v.x, vy: v.y, vz: v.z, t: 0, spin: 9 });
    this.throwT = 0;
  }

  /** Dotted throw arc and landing ring while aiming a grenade. */
  private previewArc(ray: THREE.Ray) {
    const p = this.handPos(), v = this.throwVel(ray);
    const b: Body = { mesh: this.ring, x: p.x, y: p.y, z: p.z, vx: v.x, vy: v.y, vz: v.z, t: 0, spin: 0 };
    const pos = this.arc.geometry.attributes.position as THREE.BufferAttribute;
    let n = 0;
    for (let i = 0; i < 64; i++) {
      pos.setXYZ(i, b.x, b.y, b.z); n = i + 1;
      for (let k = 0; k < 3; k++) this.stepBody(b, 1 / 45, false);
      if (b.vy === 0 && Math.hypot(b.vx, b.vz) < 0.5) break;
    }
    for (let i = n; i < 64; i++) pos.setXYZ(i, b.x, b.y, b.z);
    pos.needsUpdate = true;
    this.arc.geometry.setDrawRange(0, n);
    this.ring.position.set(b.x, b.y + 0.03, b.z);
    this.arc.visible = this.ring.visible = true;
  }

  private dropMag(id: WeaponId) {
    const mesh = new THREE.Mesh(this.magGeo[id], this.magMat);
    mesh.castShadow = true;
    this.scene.add(mesh);
    const p = this.gun.position;
    this.dropped.push({ mesh, x: p.x, y: p.y - 0.12, z: p.z, vx: (Math.random() - 0.5) * 0.6, vy: -0.5, vz: (Math.random() - 0.5) * 0.6, t: 0, spin: 4 });
    if (this.dropped.length > 12) { const o = this.dropped.shift()!; this.scene.remove(o.mesh); }
  }

  private updateBodies(dt: number) {
    for (const b of this.dropped) {
      b.t += dt;
      if (b.t < 3) { const hit = this.stepBody(b, dt, false); if (hit > 1.5) this.ctx.sound.tink(0.4); }
      b.mesh.position.set(b.x, b.y, b.z);
      b.mesh.rotation.z += b.spin * dt * (b.vy === 0 ? 0 : 1);
    }
    while (this.dropped.length && this.dropped[0].t > 25) this.scene.remove(this.dropped.shift()!.mesh);
    for (const b of this.casings) {
      b.t += dt;
      if (b.t < 2.5) {
        const hit = this.stepBody(b, dt, false);
        // the first couple of bounces ring (brass) / thud (shotgun hull); close by only
        if (hit > 1.2 && b.mesh.userData.bounces++ < 3 && Math.abs(b.x - this.ctx.player.x) + Math.abs(b.z - this.ctx.player.z) < 12)
          this.ctx.sound.casing(!!b.mesh.userData.hull, Math.min(1, hit / 3));
      }
      b.mesh.position.set(b.x, b.y, b.z);
      if (b.vy !== 0) { b.mesh.rotation.y += b.spin * dt; b.mesh.rotation.x += b.spin * 0.6 * dt; }
    }
    while (this.casings.length && this.casings[0].t > 8) { const m = this.casings.shift()!.mesh as THREE.Mesh; m.visible = false; this.casePool.push(m); }
    for (const g of this.nades) {
      g.t += dt;
      const sub = 3;
      for (let k = 0; k < sub; k++) { const hit = this.stepBody(g, dt / sub, true); if (hit > 1.5) this.ctx.sound.tink(Math.min(1, hit / 6)); }
      g.mesh.position.set(g.x, g.y, g.z);
      g.mesh.rotation.z -= g.spin * dt; g.mesh.rotation.y += g.spin * 0.3 * dt;
      // fuse: blinks faster near the end
      if (g.t > GRENADE_FUSE) { this.scene.remove(g.mesh); this.explode(g.x, g.y, g.z, 0.95); g.t = -1; }
    }
    this.nades = this.nades.filter((g) => g.t >= 0);
  }

  private updateRockets(dt: number) {
    for (const r of this.rockets) {
      r.t += dt;
      const nx = r.x + r.vx * dt, ny = r.y + r.vy * dt, nz = r.z + r.vz * dt;
      r.vy -= 1.5 * dt;
      const o = new THREE.Vector3(r.x, r.y, r.z), dv = new THREE.Vector3(nx - r.x, ny - r.y, nz - r.z);
      const len = dv.length(); dv.divideScalar(len || 1);
      const hit = this.trace(o, dv, len, true);
      if (hit.dist < len || ny <= 0.05 || r.t > 6) {
        const p = o.addScaledVector(dv, Math.min(hit.dist, len));
        // a rocket straight into a vehicle destroys it (it blows up where it is hit)
        if (hit.veh && hit.dist < len && !hit.veh.wrecked) this.blowUp(hit.veh);
        else this.explode(p.x, Math.max(0, p.y), p.z, 1.2);
        r.t = -1;
      } else {
        r.x = nx; r.y = ny; r.z = nz;
        r.mesh.position.set(nx, ny, nz);
        r.mesh.rotation.set(0, -Math.atan2(r.vz, r.vx), Math.atan2(r.vy, Math.hypot(r.vx, r.vz)), 'YZX');
        this.ctx.effects.smoke(nx - r.vx * 0.02, ny, nz - r.vz * 0.02, false, true);
      }
    }
    for (const r of this.rockets) if (r.t < 0) this.scene.remove(r.mesh);
    this.rockets = this.rockets.filter((r) => r.t >= 0);
  }

  /** Blast: kills people nearby, wrecks/chain-explodes vehicles, hurts the player. */
  explode(x: number, y: number, z: number, size = 1) {
    const c = this.ctx;
    c.effects.explosion(x, y, z, size);
    const pl = c.player;
    c.sound.boom(Math.hypot(pl.x - x, pl.z - z));
    const R = 8 * size;
    for (const p of c.peds) {
      const d = Math.hypot(p.x - x, p.z - z);
      if (d > R * 1.8) continue;
      if (d < R) {
        const dx = (p.x - x) / (d || 1), dz = (p.z - z) / (d || 1);
        if (p.damage((400 * (1 - d / R) + 60) * IMPACT, dx, dz, Math.min(18, (6 + (R - d)) * 1.6))) { c.effects.blood(p.x, p.y + 1, p.z, dx, dz, 1.5); c.effects.pool(p.x, p.z, p.y); c.onKill(p.cop ? 'cop' : 'ped', p.x, p.z); }
      } else p.panic(x, z);
    }
    for (const v of c.vehicles) {
      if (v.dead || v.wrecked) continue;
      const d = Math.hypot(v.x - x, v.z - z);
      if (d < R) {
        this.damageVehicle(v, (260 * (1 - d / R) + 30) * IMPACT);
        // blast throws it: up, away from the centre, spinning (lighter vehicles fly further)
        const k = (1 - d / R) * size / Math.sqrt(v.mass), dx = (v.x - x) / (d || 1), dz = (v.z - z) / (d || 1);
        if (d < R * 0.75) c.hitOccupant(v, (300 * (1 - d / R) + 40) * IMPACT, false, v.x, v.y + 1, v.z, dx, dz);
        if (v.ai) { v.ai = null; if (v.driver === 'ai') v.driver = null; }
        if (d < R * 0.7) for (let k = 0; k < 2; k++) v.puncture(v.x + (Math.random() - 0.5) * 6, v.z + (Math.random() - 0.5) * 6);
        if (d < R * 0.8) { v.smashGlass(); c.effects.glass(v.x, v.y + 1.2, v.z, 1.5); }
        v.dent(x, v.y + 0.7, z, 0.18 * (1 - d / R));
        // thrown up and away, spinning (twice the old blast force, but lighter vehicles still fly further than a bus)
        v.launch(dx * Math.min(12, 6 * k * 1.5), Math.min(12, 3 + 5 * k * 1.5), dz * Math.min(12, 6 * k * 1.5), Math.min(6.5, 3 * k * 1.5));
        // right next to a rocket / grenade blast: the fuel catches, it burns briefly and goes up too
        if (d < R * 0.4 && size >= 0.95 && v.burnT < 0) v.burnT = 4.4;
      }
    }
    const dp = Math.hypot(pl.x - x, pl.z - z);
    if (dp < R) c.hurtPlayer(110 * (1 - dp / R), x, z);
  }

  /** Burning vehicles: smoke, fire, then the blast. Call every frame. */
  updateVehicles(dt: number) {
    for (const v of this.ctx.vehicles) {
      if (v.dead || v.wrecked) continue;
      if (v.hp < v.maxHp * 0.3 && Math.random() < dt * 10) this.ctx.effects.smoke(v.x, v.y + 1.2, v.z, v.hp < v.maxHp * 0.15, false);
      // crash stages, from the bonnet: light grey smoke, thick dark smoke, then a small fire (the next hit blows it up)
      const st = v.crashStage;
      if (st && v.burnT < 0 && Math.abs(v.x - this.ctx.player.x) < 150 && Math.abs(v.z - this.ctx.player.z) < 150) {
        const L = v.halfL * 0.7, bx = v.x + Math.cos(v.h) * L, bz = v.z + Math.sin(v.h) * L;
        if (Math.random() < dt * (st === 1 ? 4 : st === 2 ? 10 : 12)) this.ctx.effects.smoke(bx, v.y + 1.0, bz, st >= 2, false);
        if (st === 3 && Math.random() < dt * 9) this.ctx.effects.smoke(bx, v.y + 0.95, bz, true, true);
      }
      // riding on a rim: sparks off the road
      const nf = v.flatCount, sp = Math.hypot(v.vx, v.vz);
      if (nf && sp > 5 && Math.random() < dt * 14 * nf && Math.abs(v.x - this.ctx.player.x) < 120 && Math.abs(v.z - this.ctx.player.z) < 120) {
        const i = v.flat.findIndex((f, k) => f && (Math.random() < 0.5 || k === v.flat.lastIndexOf(true)));
        const fx = Math.cos(v.h), fz = Math.sin(v.h), a = (i < 2 ? 1 : -1) * v.spec.halfLen * 0.62, l = (i % 2 ? 1 : -1) * 0.8;
        this.ctx.effects.impact(v.x + fx * a - fz * l, v.y + 0.1, v.z + fz * a + fx * l, false);
      }
      if (v.flipped) this.damageVehicle(v, dt * 6);   // upside-down cars catch fire after a while
      if (v.burnT >= 0) {
        v.burnT += dt;
        if (Math.random() < dt * 16) this.ctx.effects.smoke(v.x + Math.cos(v.h) * v.spec.halfLen * 0.6, v.y + 1, v.z + Math.sin(v.h) * v.spec.halfLen * 0.6, true, true);
        if (v.burnT > 6) {   // burns a good while: time to get out
          v.wreck();
          v.driver = null;
          this.explode(v.x, v.y, v.z, v.type === 'bus' || v.type === 'truck' ? 1.4 : 1);
          this.ctx.onKill(v.type === 'police' ? 'cop' : 'vehicle', v.x, v.z);
        }
      }
    }
  }
}

/** Distance along the ray to a vertical capsule-ish cylinder, or -1. */
function rayVsUpright(o: THREE.Vector3, d: THREE.Vector3, cx: number, y0: number, y1: number, cz: number, r: number): number {
  const ox = o.x - cx, oz = o.z - cz;
  const a = d.x * d.x + d.z * d.z;
  if (a < 1e-8) return -1;
  const b = 2 * (ox * d.x + oz * d.z), c = ox * ox + oz * oz - r * r;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return -1;
  const sq = Math.sqrt(disc);
  for (const t of [(-b - sq) / (2 * a), (-b + sq) / (2 * a)]) {
    if (t < 0) continue;
    const y = o.y + d.y * t;
    if (y >= y0 && y <= y1) return t;
  }
  return -1;
}
