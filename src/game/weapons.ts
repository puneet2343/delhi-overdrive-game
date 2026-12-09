import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Effects } from './fx';
import type { Ped } from './people';
import type { Vehicle } from './vehicles';
import type { World } from './world';

export type WeaponId = 'pistol' | 'ak' | 'sniper' | 'rpg';
interface Def {
  name: string; file: string; len: number; flipX: boolean; dmg: number; rate: number; auto: boolean; mag: number;
  reload: number; spread: number; range: number; zoomFov: number; twoHand: boolean; key: string;
}
export const WEAPONS: Record<WeaponId, Def> = {
  pistol: { name: 'Pistol', file: 'gun_pistol', len: 0.2, flipX: false, dmg: 34, rate: 0.26, auto: false, mag: 15, reload: 1.2, spread: 0.012, range: 140, zoomFov: 45, twoHand: false, key: '1' },
  ak: { name: 'AK-47', file: 'gun_ak', len: 0.88, flipX: false, dmg: 30, rate: 0.1, auto: true, mag: 30, reload: 2.0, spread: 0.028, range: 260, zoomFov: 42, twoHand: true, key: '2' },
  sniper: { name: 'Sniper', file: 'gun_sniper', len: 1.22, flipX: false, dmg: 250, rate: 1.1, auto: false, mag: 5, reload: 2.4, spread: 0, range: 700, zoomFov: 11, twoHand: true, key: '3' },
  rpg: { name: 'Rocket launcher', file: 'gun_rpg', len: 1.0, flipX: false, dmg: 0, rate: 1.6, auto: false, mag: 1, reload: 1.8, spread: 0.004, range: 300, zoomFov: 45, twoHand: true, key: '4' },
};
const ORDER: WeaponId[] = ['pistol', 'ak', 'sniper', 'rpg'];

/** Gun model normalised so the barrel points along +x, centred, `len` metres long. */
const guns = new Map<WeaponId, THREE.Object3D>();
export async function loadGuns(base: string) {
  const loader = new GLTFLoader();
  await Promise.all(ORDER.map(async (id) => {
    const d = WEAPONS[id];
    try {
      const g = await loader.loadAsync(`${base}/assets/models/${d.file}.glb`);
      g.scene.updateMatrixWorld(true);
      const byMat = new Map<THREE.Material, THREE.BufferGeometry[]>();
      g.scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh || /rocket/i.test(m.name)) return;   // the RPG file has a spare rocket floating above it
        const geo = m.geometry.clone().applyMatrix4(m.matrixWorld);
        for (const k of Object.keys(geo.attributes)) if (!['position', 'normal', 'uv'].includes(k)) geo.deleteAttribute(k);
        const mat = Array.isArray(m.material) ? m.material[0] : m.material;
        (mat as THREE.MeshStandardMaterial).transparent = false;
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
  pistol: { yaw: 0, roll: 0 }, ak: { yaw: 0, roll: 0 }, sniper: { yaw: 0, roll: 0 }, rpg: { yaw: Math.PI, roll: 0 },
};

export interface Ctx {
  world: World; effects: Effects; peds: Ped[]; vehicles: Vehicle[];
  sound: { shot(kind: WeaponId): void; boom(dist: number): void; click(): void };
  onKill(kind: 'ped' | 'cop' | 'vehicle', x: number, z: number): void;
  onShot(x: number, z: number): void;
  hurtPlayer(dmg: number, fromX: number, fromZ: number): void;
  player: { x: number; y: number; z: number; vehicle: Vehicle | null };
}

interface Rocket { mesh: THREE.Object3D; x: number; y: number; z: number; vx: number; vy: number; vz: number; t: number }

export class Arsenal {
  current: WeaponId | null = null;
  ammo: Record<WeaponId, number> = { pistol: 15, ak: 30, sniper: 5, rpg: 1 };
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
      const m = g ? g.clone(true) : new THREE.Mesh(new THREE.BoxGeometry(WEAPONS[id].len, 0.08, 0.05), new THREE.MeshStandardMaterial({ color: 0x222222 }));
      m.rotation.set(FIX[id].roll, FIX[id].yaw, 0);
      m.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
      m.visible = false;
      this.gun.add(m);
      this.gunModels.set(id, m);
    }
  }

  get def() { return this.current ? WEAPONS[this.current] : null; }

  select(id: WeaponId | null) {
    if (this.current === id) id = null;
    this.current = id;
    this.reloadT = 0;
    for (const [k, m] of this.gunModels) m.visible = k === id;
  }
  cycle(dir: number) {
    const i = this.current ? ORDER.indexOf(this.current) : -1;
    const n = (i + dir + ORDER.length + 1) % (ORDER.length + 1);
    this.select(n === ORDER.length ? null : ORDER[n]);
  }
  reload() {
    const d = this.def;
    if (!d || this.reloadT > 0 || this.ammo[this.current!] >= d.mag) return;
    this.reloadT = d.reload;
  }

  /** Put the gun's centre at `center`, barrel along yaw/pitch (pitch > 0 = down). */
  place(center: THREE.Vector3, yaw: number, pitch: number) {
    this.gun.visible = !!this.current;
    if (!this.current) return;
    this.gun.position.copy(center);
    this.gun.rotation.set(0, -yaw, -pitch + this.recoil, 'YZX');
  }

  /** Where the gun and both hands go, and how the hands are turned.
      shR/shL = shoulder joints, d = barrel direction, right = body right. Rifles: butt in the right
      shoulder pocket, right hand on the pistol grip, left hand under the fore-end. Pistol: two-hand grip
      at arm's length. RPG: tube on the right shoulder. */
  holdPose(shR: THREE.Vector3, shL: THREE.Vector3, d: THREE.Vector3, right: THREE.Vector3) {
    const id = this.current!, L = WEAPONS[id].len;
    const up = new THREE.Vector3().crossVectors(right, d).normalize();   // up relative to the barrel
    const center = new THREE.Vector3(), rh = new THREE.Vector3(), lh = new THREE.Vector3();
    const kick = this.recoil * 0.25;
    const V = () => new THREE.Vector3();
    let rPalm: THREE.Vector3, lPalm: THREE.Vector3, rDir: THREE.Vector3, lDir: THREE.Vector3;
    if (id === 'pistol') {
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
      const pocket = V().copy(shR).addScaledVector(right, -0.07).addScaledVector(up, -0.03).addScaledVector(d, 0.02 - kick);
      center.copy(pocket).addScaledVector(d, L * 0.5).addScaledVector(up, -0.035);
      const gripAt = id === 'sniper' ? 0.36 : 0.28, foreAt = id === 'sniper' ? 0.58 : 0.5;
      rh.copy(pocket).addScaledVector(d, gripAt - 0.05).addScaledVector(up, -0.08).addScaledVector(right, 0.01);
      lh.copy(pocket).addScaledVector(d, foreAt - 0.07).addScaledVector(up, -0.025).addScaledVector(right, -0.04);
      rPalm = right.clone().negate(); rDir = V().copy(d).addScaledVector(up, -0.7).normalize();
      lPalm = V().copy(up).addScaledVector(right, 0.5).normalize(); lDir = V().copy(d).addScaledVector(right, 0.55).normalize();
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
    this.recoil = Math.max(0, this.recoil - dt * 3);
    this.updateRockets(dt);
    const id = this.current;
    if (!id) return;
    const d = WEAPONS[id];
    if (this.reloadT > 0) { this.reloadT -= dt; if (this.reloadT <= 0) this.ammo[id] = d.mag; return; }
    const want = d.auto ? fireHeld : firePressed;
    if (!want || this.cool > 0) return;
    if (this.ammo[id] <= 0) { this.ctx.sound.click(); this.cool = 0.3; this.reload(); return; }
    this.cool = d.rate;
    this.ammo[id]--;
    this.shots++;
    this.recoil = id === 'pistol' ? 0.12 : id === 'ak' ? 0.06 : 0.25;
    this.gun.updateMatrixWorld(true);
    const mz = this.muzzle(new THREE.Vector3());
    const dir = ray.direction.clone();
    const sp = d.spread * (aiming ? 0.35 : 0.9);
    dir.x += (Math.random() - 0.5) * sp * 2; dir.y += (Math.random() - 0.5) * sp * 2; dir.z += (Math.random() - 0.5) * sp * 2;
    dir.normalize();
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
    this.ctx.effects.muzzle(mz.x, mz.y, mz.z, dir.x, dir.y, dir.z, id === 'sniper');
    const hit = this.trace(ray.origin, dir, d.range, true);
    const hp = ray.origin.clone().addScaledVector(dir, hit.dist);
    this.ctx.effects.tracer(mz.x, mz.y, mz.z, hp.x, hp.y, hp.z);
    const fx = this.ctx.effects;
    const hx = dir.x, hz = dir.z, hl = Math.hypot(hx, hz) || 1;
    if (hit.ped) {
      const p = hit.ped;
      fx.blood(hp.x, hp.y, hp.z, hx / hl, hz / hl, id === 'sniper' ? 2 : 1);
      const head = hp.y - p.y > 1.45;
      if (p.damage(head ? d.dmg * 3 : d.dmg, hx / hl, hz / hl, id === 'sniper' ? 4 : 1.5)) {
        fx.pool(p.x + hx / hl * 0.6, p.z + hz / hl * 0.6, p.y);
        this.ctx.onKill('ped', p.x, p.z);
      }
    } else if (hit.veh) {
      fx.impact(hp.x, hp.y, hp.z, false);
      this.damageVehicle(hit.veh, d.dmg * (id === 'sniper' ? 0.6 : 1));
    } else if (hit.dist < d.range) fx.impact(hp.x, hp.y, hp.z);
  }

  damageVehicle(v: Vehicle, dmg: number) {
    if (v.wrecked) return;
    v.hp -= dmg;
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
        this.explode(p.x, Math.max(0, p.y), p.z, 1.2);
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
        if (p.damage(400 * (1 - d / R) + 60, dx, dz, 6 + (R - d))) { c.effects.blood(p.x, p.y + 1, p.z, dx, dz, 1.5); c.effects.pool(p.x, p.z, p.y); c.onKill('ped', p.x, p.z); }
      } else p.panic(x, z);
    }
    for (const v of c.vehicles) {
      if (v.dead || v.wrecked) continue;
      const d = Math.hypot(v.x - x, v.z - z);
      if (d < R) {
        this.damageVehicle(v, 260 * (1 - d / R) + 30);
        // blast throws it: up, away from the centre, spinning (lighter vehicles fly further)
        const k = (1 - d / R) * size / Math.sqrt(v.mass), dx = (v.x - x) / (d || 1), dz = (v.z - z) / (d || 1);
        if (v.ai) { v.ai = null; if (v.driver === 'ai') v.driver = null; }
        v.launch(dx * Math.min(9, 6 * k), Math.min(10, 3 + 5 * k), dz * Math.min(9, 6 * k), Math.min(5, 3 * k));   // car ~3-4 m, bike ~5 m, bus ~1.5 m
      }
    }
    const dp = Math.hypot(pl.x - x, pl.z - z);
    if (dp < R) c.hurtPlayer(110 * (1 - dp / R), x, z);
  }

  /** Burning vehicles: smoke, fire, then the blast. Call every frame. */
  updateVehicles(dt: number) {
    for (const v of this.ctx.vehicles) {
      if (v.dead || v.wrecked) continue;
      if (v.hp < 45 && Math.random() < dt * 10) this.ctx.effects.smoke(v.x, v.y + 1.2, v.z, v.hp < 25, false);
      if (v.flipped) this.damageVehicle(v, dt * 11);   // upside-down cars catch fire after a while
      if (v.burnT >= 0) {
        v.burnT += dt;
        if (Math.random() < dt * 16) this.ctx.effects.smoke(v.x + Math.cos(v.h) * v.spec.halfLen * 0.6, v.y + 1, v.z + Math.sin(v.h) * v.spec.halfLen * 0.6, true, true);
        if (v.burnT > 3.5) {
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
