import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Effects } from './fx';
import type { Ped } from './people';
import type { Vehicle } from './vehicles';
import type { World } from './world';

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
const THROWN = (id: WeaponId | null) => id === 'grenade' || id === 'sticky';
const smooth = (t: number) => { t = Math.min(1, Math.max(0, t)); return t * t * (3 - 2 * t); };
const GRENADE_FUSE = 2.8;

const WOOD = 0x5e3a20;
/** colours for gun models that come plain white (material name -> colour) */
const PAINT: Partial<Record<WeaponId, Record<string, number>>> = {
  shotgun: { Material: 0x26272a, 'Material.001': WOOD, 'Material.002': 0x1b1c1e, 'Material.003': 0x121212, 'Material.004': WOOD },
};
/** Gun model normalised so the barrel points along +x, centred, `len` metres long. */
const guns = new Map<WeaponId, THREE.Object3D>();
export async function loadGuns(base: string) {
  const loader = new GLTFLoader();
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
  sound: { shot(kind: WeaponId): void; spin(on: number): void; boom(dist: number): void; click(): void; pop(): void; magOut(): void; magIn(): void; tink(k?: number): void };
  onKill(kind: 'ped' | 'cop' | 'vehicle', x: number, z: number): void;
  onShot(x: number, z: number): void;
  hurtPlayer(dmg: number, fromX: number, fromZ: number): void;
  /** a bullet / blast reached the person inside a vehicle */
  hitOccupant(v: Vehicle, dmg: number, head: boolean, x: number, y: number, z: number, dx: number, dz: number): void;
  player: { x: number; y: number; z: number; vehicle: Vehicle | null };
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
  reloadT = 0;
  gun = new THREE.Group();
  private gunModels = new Map<WeaponId, THREE.Object3D>();
  private rockets: Rocket[] = [];
  private rocketGeo = new THREE.CylinderGeometry(0.05, 0.05, 0.7, 8).rotateZ(Math.PI / 2);
  private rocketMat = new THREE.MeshStandardMaterial({ color: 0x4a5030, roughness: 0.6 });
  recoil = 0;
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
  /** 0..1 through the reload, or -1 when not reloading. */
  get reloadFrac() { const d = this.def; return d && this.reloadT > 0 ? 1 - this.reloadT / d.reload : -1; }

  get def() { return this.current ? WEAPONS[this.current] : null; }

  select(id: WeaponId | null) {
    if (this.current === id) id = null;
    this.current = id;
    this.reloadT = 0;
    for (const [k, m] of this.gunModels) m.visible = k === id;
  }
  cycle(dir: number) {
    const i = this.current ? WHEEL.indexOf(this.current) : -1;
    const n = (i + dir + WHEEL.length + 1) % (WHEEL.length + 1);
    this.select(n === WHEEL.length ? null : WHEEL[n]);
  }
  reload() {
    const d = this.def;
    if (!d || this.reloadT > 0 || this.ammo[this.current!] >= d.mag) return;
    this.reloadT = d.reload;
    this.reloadStage = 0;
  }

  /** Put the gun's centre at `center`, barrel along yaw/pitch (pitch > 0 = down). */
  place(center: THREE.Vector3, yaw: number, pitch: number) {
    this.gun.visible = !!this.current;
    if (!this.current) return;
    this.gun.position.copy(center);
    // magazine change: the gun rolls over to show the mag well, then comes back
    const f = this.reloadFrac, tilt = f >= 0 && !THROWN(this.current) ? Math.sin(Math.PI * smooth(f)) * (this.current === 'rpg' || this.current === 'minigun' ? 0.15 : 0.55) : 0;
    this.gun.rotation.set(tilt, -yaw, -pitch + this.recoil - tilt * 0.3, 'YZX');
    // the grenade leaves the hand when thrown; a new one comes out of the pocket
    if (THROWN(this.current)) this.gunModels.get(this.current!)!.visible = this.throwT > 0.45 && this.ammo[this.current!] > 0 && this.reloadT <= 0;
  }

  /** Where the gun and both hands go, and how the hands are turned.
      shR/shL = shoulder joints, d = barrel direction, right = body right. Rifles: butt in the right
      shoulder pocket, right hand on the pistol grip, left hand under the fore-end. Pistol: two-hand grip
      at arm's length. RPG: tube on the right shoulder. */
  holdPose(shR: THREE.Vector3, shL: THREE.Vector3, d: THREE.Vector3, right: THREE.Vector3, aimK = 0) {
    const id = this.current!, L = WEAPONS[id].len;
    const up = new THREE.Vector3().crossVectors(right, d).normalize();   // up relative to the barrel
    const center = new THREE.Vector3(), rh = new THREE.Vector3(), lh = new THREE.Vector3();
    const kick = this.recoil * 0.25;
    const V = () => new THREE.Vector3();
    let rPalm: THREE.Vector3, lPalm: THREE.Vector3, rDir: THREE.Vector3, lDir: THREE.Vector3;
    const WUP = new THREE.Vector3(0, 1, 0);
    if (THROWN(id)) {
      // ready: grenade at the chest; aiming: arm cocked back beside the head; just thrown: arm follows through
      const chest = V().addVectors(shR, shL).multiplyScalar(0.5);
      const ready = V().copy(chest).addScaledVector(d, 0.3).addScaledVector(WUP, -0.12).addScaledVector(right, 0.08);
      const cocked = V().copy(shR).addScaledVector(d, -0.16).addScaledVector(WUP, 0.16).addScaledVector(right, 0.1);
      const thrown = V().copy(shR).addScaledVector(d, 0.55).addScaledVector(WUP, -0.12).addScaledVector(right, -0.08);
      const ft = this.throwT < 0.45 ? 1 - smooth(this.throwT / 0.45) : 0;
      rh.copy(ready).lerp(cocked, aimK).lerp(thrown, ft);
      center.copy(rh).addScaledVector(d, 0.03).addScaledVector(WUP, 0.04);
      lh.copy(chest).addScaledVector(d, 0.32 + 0.12 * aimK).addScaledVector(WUP, -0.12 + 0.2 * aimK).addScaledVector(right, -0.12);
      rPalm = right.clone().negate(); rDir = V().copy(d).addScaledVector(WUP, 0.6).normalize();
      lPalm = right.clone(); lDir = V().copy(d).addScaledVector(WUP, 0.3).normalize();
      return { center, rh, lh, rPalm, lPalm, rDir, lDir };
    }
    if (id === 'pistol' || id === 'uzi') {
      const chest = V().addVectors(shR, shL).multiplyScalar(0.5);
      const grip = chest.addScaledVector(d, 0.48 - kick).addScaledVector(up, -0.02).addScaledVector(right, 0.03);
      center.copy(grip).addScaledVector(d, 0.03).addScaledVector(up, 0.045);
      rh.copy(grip).addScaledVector(d, -0.07);
      lh.copy(grip).addScaledVector(d, -0.06).addScaledVector(right, -0.045).addScaledVector(up, -0.025);
      rPalm = right.clone().negate(); rDir = V().copy(d).addScaledVector(up, -0.45).normalize();
      lPalm = V().copy(right).addScaledVector(up, 0.3).normalize(); lDir = V().copy(d).addScaledVector(up, -0.5).addScaledVector(right, 0.2).normalize();
    } else if (id === 'rpg') {
      center.copy(shR).addScaledVector(up, 0.1).addScaledVector(right, -0.04).addScaledVector(d, 0.12 - kick);
      rh.copy(center).addScaledVector(d, 0.1).addScaledVector(up, -0.2).addScaledVector(right, 0.02);
      lh.copy(center).addScaledVector(d, 0.3).addScaledVector(up, -0.16).addScaledVector(right, -0.02);
      rPalm = right.clone().negate(); rDir = V().copy(d).addScaledVector(up, -0.6).normalize();
      lPalm = V().copy(right).addScaledVector(up, 0.4).normalize(); lDir = V().copy(d).addScaledVector(up, -0.5).normalize();
    } else {
      // butt in the shoulder pocket (a little in from the shoulder joint), sights up near the eye line
      // (minigun: carried low at the hip, not shouldered)
      const hip = id === 'minigun';
      const pocket = V().copy(shR).addScaledVector(right, hip ? 0.02 : -0.07).addScaledVector(up, hip ? -0.42 : -0.03).addScaledVector(d, (hip ? 0.12 : 0.02) - kick);
      center.copy(pocket).addScaledVector(d, L * (hip ? 0.38 : 0.5)).addScaledVector(up, hip ? 0.02 : -0.035);
      const gripAt = id === 'sniper' ? 0.36 : hip ? 0.1 : 0.28, foreAt = id === 'sniper' ? 0.58 : hip ? 0.42 : id === 'shotgun' ? 0.56 : 0.5;
      rh.copy(pocket).addScaledVector(d, gripAt - 0.05).addScaledVector(up, -0.08).addScaledVector(right, 0.01);
      lh.copy(pocket).addScaledVector(d, foreAt - 0.07).addScaledVector(up, -0.025).addScaledVector(right, -0.04);
      rPalm = right.clone().negate(); rDir = V().copy(d).addScaledVector(up, -0.7).normalize();
      lPalm = V().copy(up).addScaledVector(right, 0.5).normalize(); lDir = V().copy(d).addScaledVector(right, 0.55).normalize();
    }
    // magazine change: left hand to the mag well (old mag drops), down to the belt for a fresh one, back in
    const f = this.reloadFrac;
    this.handItem.visible = false;
    if (f >= 0) {
      const well = V().copy(center).addScaledVector(up, id === 'rpg' ? 0.05 : -0.1).addScaledVector(d, id === 'pistol' || id === 'uzi' ? -0.04 : id === 'rpg' ? L * 0.45 : L * 0.05);
      const belt = V().copy(shL).addScaledVector(WUP, -0.55).addScaledVector(d, 0.12).addScaledVector(right, 0.05);
      const home = lh.clone();
      if (f < 0.2) lh.copy(home).lerp(well, smooth(f / 0.2));
      else if (f < 0.5) lh.copy(well).lerp(belt, smooth((f - 0.2) / 0.3));
      else if (f < 0.8) lh.copy(belt).lerp(well, smooth((f - 0.5) / 0.3));
      else lh.copy(well).lerp(home, smooth((f - 0.8) / 0.2));
      if (f > 0.38 && f < 0.8) {   // fresh mag in the left hand
        this.handItem.geometry = this.magGeo[id];
        this.handItem.position.copy(lh).addScaledVector(WUP, id === 'rpg' ? 0 : 0.06);
        this.handItem.rotation.set(0, -Math.atan2(d.z, d.x), 0);
        this.handItem.visible = true;
      }
      lPalm = V().copy(up).addScaledVector(right, 0.3).normalize();
    }
    return { center, rh, lh, rPalm, lPalm, rDir, lDir };
  }
  muzzle(out: THREE.Vector3) {
    const d = this.def!; const e = this.gun.matrixWorld.elements;
    return out.set(e[12] + e[0] * d.len * 0.5, e[13] + e[1] * d.len * 0.5, e[14] + e[2] * d.len * 0.5);
  }

  /** Per frame. `ray` = camera ray through the crosshair. */
  update(dt: number, fireHeld: boolean, firePressed: boolean, aiming: boolean, ray: THREE.Ray) {
    this.cool -= dt;
    this.recoil = Math.max(0, this.recoil - dt * (this.current === 'sniper' ? 6 : 3));   // the sniper settles fast
    this.updateRockets(dt);
    this.updateBodies(dt);
    this.updateStickies(dt);
    this.throwT += dt;
    const id = this.current;
    this.arc.visible = this.ring.visible = false;
    // minigun barrels wind up while the trigger is held, run down when let go
    const spinning = id === 'minigun' && fireHeld && this.reloadT <= 0;
    this.spin = Math.max(0, Math.min(1, this.spin + (spinning ? dt / WEAPONS.minigun.spinUp! : -dt / 0.9)));
    this.ctx.sound.spin(id === 'minigun' ? this.spin : 0);
    if (!id) return;
    const d = WEAPONS[id];
    if (this.reloadT > 0) {   // unlimited spare magazines: only the time to change one
      this.reloadT -= dt;
      const f = this.reloadFrac;
      if (this.reloadStage === 0 && f > 0.18) { this.reloadStage = 1; if (id !== 'rpg' && !THROWN(id) && id !== 'shotgun') { this.dropMag(id); this.ctx.sound.magOut(); } }
      if (this.reloadStage === 1 && f > 0.78) { this.reloadStage = 2; this.ctx.sound.magIn(); }
      if (this.reloadT <= 0) { this.ammo[id] = d.mag; this.reloadT = 0; }
      return;
    }
    if (THROWN(id) && aiming) this.previewArc(ray);
    const want = d.auto ? fireHeld : firePressed;
    if (!want || this.cool > 0) return;
    if (id === 'minigun' && this.spin < 0.95) return;
    if (this.ammo[id] <= 0) { this.ctx.sound.click(); this.cool = 0.3; this.reload(); return; }
    this.cool = d.rate;
    this.ammo[id]--;
    this.shots++;
    if (THROWN(id)) { this.throwNade(ray, id === 'sticky'); if (this.ammo[id] <= 0) this.reload(); return; }
    this.recoil = { pistol: 0.12, uzi: 0.05, shotgun: 0.3, ak: 0.06, m416: 0.045, sniper: 0.12, minigun: 0.02, rpg: 0.25, grenade: 0, sticky: 0 }[id];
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
      this.ctx.effects.muzzle(mz.x, mz.y, mz.z, -v.x / 55, -v.y / 55, -v.z / 55, true);
      this.ammo[id] = 0; this.reload();
      return;
    }
    this.ctx.effects.muzzle(mz.x, mz.y, mz.z, dir.x, dir.y, dir.z, id === 'sniper' || id === 'shotgun');
    const n = d.pellets ?? 1;
    for (let i = 0; i < n; i++) this.bullet(id, mz, ray.origin, i ? aimDir() : dir, i === 0 || i % 3 === 0);
  }

  /** One bullet / pellet from the crosshair ray: people, vehicles (paint, glass, tyres, driver), walls. */
  private bullet(id: WeaponId, mz: THREE.Vector3, origin: THREE.Vector3, dir: THREE.Vector3, tracer: boolean) {
    const d = WEAPONS[id], ray = { origin };
    const hit = this.trace(ray.origin, dir, d.range, true);
    const hp = ray.origin.clone().addScaledVector(dir, hit.dist);
    if (tracer) this.ctx.effects.tracer(mz.x, mz.y, mz.z, hp.x, hp.y, hp.z);
    const fx = this.ctx.effects;
    const hx = dir.x, hz = dir.z, hl = Math.hypot(hx, hz) || 1;
    // shotgun pellets lose punch with distance (deadly close up, weak across the road)
    const fall = id === 'shotgun' ? Math.max(0.25, 1 - hit.dist / d.range) : 1;
    if (hit.ped) {
      const p = hit.ped;
      fx.blood(hp.x, hp.y, hp.z, hx / hl, hz / hl, id === 'sniper' ? 3 : id === 'shotgun' ? 0.6 : 1);
      const head = hp.y - p.y > 1.45;
      if (p.damage((head ? d.dmg * 3 : d.dmg) * fall, hx / hl, hz / hl, (d.push ?? 1.5) * fall)) {
        fx.pool(p.x + hx / hl * 0.6, p.z + hz / hl * 0.6, p.y);
        this.ctx.onKill(p.cop ? 'cop' : 'ped', p.x, p.z);
      }
    } else if (hit.veh) {
      fx.impact(hp.x, hp.y, hp.z, false);
      if (id === 'sniper') {   // a heavy round: sparks, the car rocks with the hit, glass goes
        fx.impact(hp.x, hp.y, hp.z, true);
        if (!hit.veh.ai || hit.veh.driver !== 'ai') hit.veh.launch(hx / hl * 0.8, 0.25, hz / hl * 0.8, 0.15);
      }
      this.damageVehicle(hit.veh, d.dmg * fall * (id === 'sniper' ? 1.4 : 1));
      // low shot near a corner: the tyre bursts
      if (hp.y - hit.veh.y < 0.75 && hit.veh.puncture(hp.x, hp.z)) { this.ctx.sound.pop(); fx.impact(hp.x, hp.y, hp.z, true); }
      // bullet holes in the paint, cracked then smashed windows
      const bh = hit.veh.bulletHit(ray.origin, dir);
      if (bh === 'glass' || bh === 'smash') { fx.glass(hp.x, hp.y, hp.z, bh === 'smash' ? 2 : 0.6); this.ctx.sound.tink(bh === 'smash' ? 1 : 0.6); }
      // ...and on through the window or the door into whoever is driving
      const occ = hit.veh.occupantHit(ray.origin, dir);
      const pen = bh === 'body' ? (id === 'sniper' || id === 'minigun' ? 1 : id === 'ak' || id === 'm416' ? 0.75 : 0.45) : 1;   // glass / open side: always
      if (occ && occ.t < hit.dist + 3.2 && Math.random() < pen) {
        const op = ray.origin.clone().addScaledVector(dir, occ.t);
        this.ctx.hitOccupant(hit.veh, d.dmg * fall, occ.head, op.x, op.y, op.z, hx / hl, hz / hl);
      }
    } else if (hit.dist < d.range) {
      fx.impact(hp.x, hp.y, hp.z);
      if (id === 'sniper') fx.impact(hp.x, hp.y, hp.z, true);   // a big puff of dust where it lands
    }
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

  /** Ray march against people, vehicles, buildings and the ground. */
  trace(o: THREE.Vector3, d: THREE.Vector3, range: number, hitPeople: boolean): { dist: number; ped?: Ped; veh?: Vehicle } {
    let best = range; let ped: Ped | undefined; let veh: Vehicle | undefined;
    if (d.y < -1e-4) best = Math.min(best, (o.y - 0) / -d.y);   // ground
    if (hitPeople) for (const p of this.ctx.peds) {
      if (p.killed || !p.human.group.visible) continue;
      const t = rayVsUpright(o, d, p.x, p.y + (p.down > 0 ? 0 : 0.1), p.y + (p.down > 0 ? 0.4 : 1.8), p.z, 0.32);
      if (t >= 0 && t < best) { best = t; ped = p; veh = undefined; }
    }
    for (const v of this.ctx.vehicles) {
      if (v.dead || v === this.ctx.player.vehicle) continue;
      if (Math.abs(v.x - o.x) > best + 10 || Math.abs(v.z - o.z) > best + 10) continue;
      const h = v.type === 'bus' ? 3.1 : v.type === 'truck' ? 2.8 : v.type === 'bike' ? 1.2 : 1.6;
      for (const c of v.circles()) {
        const t = rayVsUpright(o, d, c.x, v.y, v.y + h, c.z, c.r * 0.9);
        if (t >= 0 && t < best) { best = t; veh = v; ped = undefined; }
      }
    }
    // buildings: march in 1.5 m steps (solids are walls up to ~25 m)
    const w = this.ctx.world;
    for (let t = 1; t < best; t += 1.5) {
      const x = o.x + d.x * t, y = o.y + d.y * t, z = o.z + d.z * t;
      if (y > 25) { if (d.y > 0) break; continue; }
      if (w.solidAt(x, z, 0)) { if (t < best) { best = t; ped = undefined; veh = undefined; } break; }
    }
    return { dist: best, ped, veh };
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
        if (p.damage(400 * (1 - d / R) + 60, dx, dz, 6 + (R - d))) { c.effects.blood(p.x, p.y + 1, p.z, dx, dz, 1.5); c.effects.pool(p.x, p.z, p.y); c.onKill(p.cop ? 'cop' : 'ped', p.x, p.z); }
      } else p.panic(x, z);
    }
    for (const v of c.vehicles) {
      if (v.dead || v.wrecked) continue;
      const d = Math.hypot(v.x - x, v.z - z);
      if (d < R) {
        this.damageVehicle(v, 260 * (1 - d / R) + 30);
        // blast throws it: up, away from the centre, spinning (lighter vehicles fly further)
        const k = (1 - d / R) * size / Math.sqrt(v.mass), dx = (v.x - x) / (d || 1), dz = (v.z - z) / (d || 1);
        if (d < R * 0.75) c.hitOccupant(v, 300 * (1 - d / R) + 40, false, v.x, v.y + 1, v.z, dx, dz);
        if (v.ai) { v.ai = null; if (v.driver === 'ai') v.driver = null; }
        if (d < R * 0.7) for (let k = 0; k < 2; k++) v.puncture(v.x + (Math.random() - 0.5) * 6, v.z + (Math.random() - 0.5) * 6);
        if (d < R * 0.8) { v.smashGlass(); c.effects.glass(v.x, v.y + 1.2, v.z, 1.5); }
        v.dent(x, v.y + 0.7, z, 0.18 * (1 - d / R));
        v.launch(dx * Math.min(9, 6 * k), Math.min(10, 3 + 5 * k), dz * Math.min(9, 6 * k), Math.min(5, 3 * k));   // car ~3-4 m, bike ~5 m, bus ~1.5 m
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
