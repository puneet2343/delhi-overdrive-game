/**
 * The Parliament at work. Both Houses sit in sessions (members arrive, the House sits, a member rises to speak,
 * the House rises and empties), with the presiding officer in the chair, officials at the Table, marshals by
 * the dais, live screens and the sound of the chamber. Hundreds of seated members are real people models posed
 * once and drawn as instances (full detail near the camera, a light copy further off). Seats only fill or empty
 * where the player can't see it happen.
 * At the doors: security checkpoints (door-frame metal detectors, baggage scanners, queue barriers) with
 * Parliament security on duty, and a guard walking the front of each public entrance.
 */
import * as THREE from 'three';
import { Ped, Human } from './people';
import { crowdNames, seatedParts, seatedHuman, dressHuman, findArms, armIK, type Dress, type ArmRig } from './models';
import type { Estate } from './parliament';
import type { World, Solid } from './world';
import type { Sound } from './audio';
import { angleDiff, pointInPoly, P2 } from './util';

interface Host {
  scene: THREE.Scene; world: World; peds: Ped[]; t: number; camera: THREE.PerspectiveCamera; sound: Sound;
  hiddenAt(x: number, z: number, far?: number): boolean;
}
type Chamber = Estate['chambers'][number];
interface Variant { near: THREE.InstancedMesh[]; far: THREE.InstancedMesh[] }
interface House {
  c: Chamber; cx: number; cz: number; group: THREE.Group;
  variants: Variant[]; seatVar: number[]; occ: boolean[];
  orator: { h: Human; rig: ArmRig | null; seat: number; t: number; rise: number; name: string } | null;
  marshals: Human[]; screen: { cv: HTMLCanvasElement; tex: THREE.CanvasTexture } | null;
  item: string; lodT: number; fillT: number; shown: boolean; present: number; order: number[];
}

const MP_DRESS: Dress[] = ['mp_white', 'mp_white', 'mp_cream', 'mp_saffron', 'mp_jacket', 'mp_suit'];
const MEMBERS = ['Shri A. K. Verma', 'Smt. Meenakshi Rao', 'Shri Gurdeep Singh', 'Dr. Farhan Siddiqui', 'Smt. Lalitha Nair', 'Shri Ramesh Yadav',
  'Shri Tenzing Bhutia', 'Smt. Kavita Deshmukh', 'Shri Joseph Kurian', 'Shri Biswajit Das', 'Smt. Anjali Thakur', 'Dr. Prakash Rawat'];
const ITEMS = ['Question Hour', 'Zero Hour', 'Discussion on the Union Budget', 'Calling Attention', 'Legislative Business', 'Matters under Rule 377'];
const SESSION = 300;   // one sitting cycle (s): arrive 0-50, sit 50-230, rise 230-270, empty 270-300

export class Assembly {
  houses: House[] = [];
  private guards: { p: Ped | null; x: number; z: number; h: number; y: number; patrol?: [number, number][]; leg: number }[] = [];
  private kit = new THREE.Group();
  private audio: { murmur: GainNode; voice: GainNode; syl: GainNode } | null = null;
  constructor(private g: Host, private estate: Estate) {}

  buildMs = 0;
  build() {
    const t0 = performance.now();
    this.buildInner();
    this.buildMs = performance.now() - t0;
  }
  private buildInner() {
    const names = crowdNames();
    if (!names.length) return;
    for (const c of this.estate.chambers) this.houses.push(this.buildHouse(c, names));
    this.buildSecurity();
    this.g.scene.add(this.kit);
  }

  /* ---------------- a House ---------------- */
  private buildHouse(c: Chamber, names: string[]): House {
    const group = new THREE.Group();
    // a dozen different people/clothes combinations, mixed across the benches
    const combos: [string, Dress][] = [];
    for (const n of names) for (const d of MP_DRESS) combos.push([n, d]);
    for (let i = combos.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [combos[i], combos[j]] = [combos[j], combos[i]]; }
    const picked = combos.slice(0, 12);
    const N = c.seats.length;
    const seatVar = c.seats.map(() => Math.floor(Math.random() * picked.length));
    const variants: Variant[] = picked.map(([n, d], vi) => {
      const cap = Math.max(1, seatVar.filter((v) => v === vi).length);
      const v: Variant = { near: [], far: [] };
      for (const part of seatedParts(n, d, 0.6)) {
        for (const far of [false, true]) {
          const im = new THREE.InstancedMesh(far ? part.far : part.geo, part.mat, cap);
          im.count = 0; im.frustumCulled = false; im.castShadow = false; im.receiveShadow = false;
          (far ? v.far : v.near).push(im); group.add(im);
        }
      }
      return v;
    });
    const cx = c.room.reduce((a, p) => a + p[0], 0) / c.room.length, cz = c.room.reduce((a, p) => a + p[1], 0) / c.room.length;
    const h: House = { c, cx, cz, group, variants, seatVar, occ: new Array(N).fill(false), orator: null, marshals: [], screen: null,
      item: ITEMS[Math.floor(Math.random() * ITEMS.length)], lodT: 0, fillT: 0, shown: false, present: 0,
      order: c.seats.map((_, i) => i).sort(() => Math.random() - 0.5) };
    this.estate.interior.add(group);
    // the chair: the presiding officer; the Table: three officials of the Secretariat
    const face = (fx: number, fz: number) => -Math.atan2(fz, fx);
    const sp = seatedHuman('car', 0.68, false, names[Math.floor(Math.random() * names.length)]);
    if (sp) { dressHuman(sp, 'mp_white'); sp.position.set(c.M[0] + c.nx * 1.9, 1.2, c.M[1] + c.nz * 1.9); sp.rotation.y = face(c.nx, c.nz); group.add(sp); }
    for (const s of [-2.4, 0, 2.4]) {
      const o = seatedHuman('car', 0.6, false, names[Math.floor(Math.random() * names.length)]);
      if (!o) continue;
      dressHuman(o, s === 0 ? 'mp_suit' : 'staff');
      const x = c.M[0] + c.nx * 4.75 + c.ux * s, z = c.M[1] + c.nz * 4.75 + c.uz * s;
      o.position.set(x, 0.1, z); o.rotation.y = face(c.nx, c.nz); group.add(o);
      const chair = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5), new THREE.MeshStandardMaterial({ color: 0x3b2716, roughness: 0.7 }));
      chair.position.set(x - c.nx * 0.1, 0.35, z - c.nz * 0.1); chair.rotation.y = face(c.nx, c.nz); group.add(chair);
    }
    // marshals either side of the dais, standing
    for (const s of [-1, 1]) {
      const m = new Human();
      m.setDress('security');
      m.group.position.set(c.M[0] + c.nx * 3.2 + c.ux * s * 6.8, 0.1, c.M[1] + c.nz * 3.2 + c.uz * s * 6.8);
      m.group.rotation.y = face(c.nx, c.nz) + s * 0.25;
      group.add(m.group); h.marshals.push(m);
    }
    // live screens on the wall either side of the chair
    const cv = document.createElement('canvas'); cv.width = 512; cv.height = 288;
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    const scrMat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
    for (const s of [-1, 1]) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(4.8, 2.7), scrMat);
      m.position.set(c.M[0] + c.ux * s * 10 + c.nx * 0.6, 6.2, c.M[1] + c.uz * s * 10 + c.nz * 0.6);
      m.rotation.y = Math.atan2(c.nx, c.nz);
      group.add(m);
    }
    h.screen = { cv, tex };
    this.setOccupancy(h, this.target(h), true);
    this.drawScreen(h);
    return h;
  }

  /** how full the House should be right now (0..1) and what it is doing */
  private phase(h: House): { occ: number; sitting: boolean; label: string } {
    const t = (this.g.t + (h.c.kind === 'lok' ? 0 : 140)) % SESSION;
    if (t < 50) return { occ: 0.3 + (t / 50) * 0.6, sitting: false, label: 'Members arriving · the House will sit shortly' };
    if (t < 230) return { occ: 0.9, sitting: true, label: 'In session' };
    if (t < 270) return { occ: 0.9 - ((t - 230) / 40) * 0.6, sitting: false, label: 'The House stands adjourned' };
    return { occ: 0.25, sitting: false, label: 'Adjourned · next sitting soon' };
  }
  private target(h: House) { return this.phase(h).occ; }

  /** Fill / empty seats towards `frac`. Seen from inside, only seats out of the camera's view change. */
  private setOccupancy(h: House, frac: number, all: boolean) {
    const want = Math.round(h.c.seats.length * frac);
    let have = h.occ.reduce((a, b) => a + (b ? 1 : 0), 0);
    const cam = this.g.camera.position, f = this.g.camera.getWorldDirection(new THREE.Vector3());
    const unseen = (i: number) => {
      const e = h.c.seats[i].m.elements, dx = e[12] - cam.x, dz = e[14] - cam.z, d = Math.hypot(dx, dz) || 1;
      return (dx * f.x + dz * f.z) / d < 0.3;
    };
    // a fixed shuffled order (cheap), starting somewhere new each time
    const N = h.order.length, start = Math.floor(Math.random() * N);
    const order = { [Symbol.iterator]: function* () { for (let k = 0; k < N; k++) yield h.order[(start + k) % N]; } };
    let changes = all ? Infinity : 2;
    for (const i of order) {
      if (changes <= 0 || have === want) break;
      if (h.orator?.seat === i) continue;
      // front rows fill first and empty last (ministers and party leaders)
      const front = h.c.seats[i].row < 2;
      if (have < want && !h.occ[i] && (all || unseen(i))) { if (!front && Math.random() < 0.3 && have < want * 0.5) continue; h.occ[i] = true; have++; changes--; }
      else if (have > want && h.occ[i] && (all || unseen(i))) { if (front && Math.random() < 0.8) continue; h.occ[i] = false; have--; changes--; }
    }
    h.present = have;
  }

  /** Near seats get the full person, the rest the light copy; recomputed a few times a second. */
  private updateLod(h: House) {
    const cam = this.g.camera.position;
    const occ: { i: number; d: number }[] = [];
    h.c.seats.forEach((s, i) => { if (h.occ[i] && h.orator?.seat !== i) occ.push({ i, d: Math.hypot(s.m.elements[12] - cam.x, s.m.elements[14] - cam.z) }); });
    occ.sort((a, b) => a.d - b.d);
    const nearN = new Array(h.variants.length).fill(0), farN = new Array(h.variants.length).fill(0);
    const off = new THREE.Matrix4().makeTranslation(-0.02, 0, 0), m = new THREE.Matrix4();
    occ.forEach(({ i }, k) => {
      const v = h.seatVar[i], near = k < 24;
      m.multiplyMatrices(h.c.seats[i].m, off);
      const list = near ? h.variants[v].near : h.variants[v].far;
      const n = near ? nearN[v]++ : farN[v]++;
      for (const im of list) if (n < im.instanceMatrix.count) im.setMatrixAt(n, m);
    });
    h.variants.forEach((v, vi) => {
      for (const im of v.near) { im.count = Math.min(nearN[vi], im.instanceMatrix.count); im.instanceMatrix.needsUpdate = true; }
      for (const im of v.far) { im.count = Math.min(farN[vi], im.instanceMatrix.count); im.instanceMatrix.needsUpdate = true; }
    });
  }

  private drawScreen(h: House) {
    if (!h.screen) return;
    const c = h.screen.cv.getContext('2d')!, lok = h.c.kind === 'lok', ph = this.phase(h);
    c.fillStyle = lok ? '#0f3a33' : '#3d0f16'; c.fillRect(0, 0, 512, 288);
    c.fillStyle = lok ? '#1f6b5e' : '#7a1f2c'; c.fillRect(0, 0, 512, 54);
    c.fillStyle = '#f3e3b0'; c.font = 'bold 30px sans-serif'; c.textAlign = 'center';
    c.fillText(lok ? 'लोक सभा  ·  LOK SABHA' : 'राज्य सभा  ·  RAJYA SABHA', 256, 38);
    c.fillStyle = '#ffffff'; c.font = '24px sans-serif';
    c.fillText(ph.sitting ? h.item : ph.label, 256, 100);
    if (ph.sitting && h.orator) { c.fillStyle = '#ffd27a'; c.font = 'bold 26px sans-serif'; c.fillText('Now speaking: ' + h.orator.name, 256, 150); }
    c.fillStyle = '#cfd8d6'; c.font = '20px sans-serif';
    c.fillText(`Members present: ${h.present} / ${h.c.seats.length}`, 256, 205);
    const d = new Date(); c.fillText(`${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}  ·  सत्यमेव जयते`, 256, 250);
    h.screen.tex.needsUpdate = true;
  }

  /** A member rises to speak: a real standing person at their seat, facing the chair, talking with their hands. */
  private newOrator(h: House) {
    if (h.orator) { h.group.remove(h.orator.h.group); h.occ[h.orator.seat] = true; h.orator = null; }
    const ph = this.phase(h);
    if (!ph.sitting) return;
    const cand = h.c.seats.map((s, i) => i).filter((i) => h.occ[i] && h.c.seats[i].row >= 1 && h.c.seats[i].row <= 6);
    if (!cand.length) return;
    const seat = cand[Math.floor(Math.random() * cand.length)];
    const hu = new Human();
    hu.setDress(MP_DRESS[Math.floor(Math.random() * MP_DRESS.length)]);
    const e = h.c.seats[seat].m.elements, x = e[12], y = e[13], z = e[14];
    hu.group.position.set(x - (h.c.S[0] - x) * 0.02, y, z - (h.c.S[1] - z) * 0.02);
    hu.group.rotation.y = -Math.atan2(h.c.S[1] - z, h.c.S[0] - x);
    h.group.add(hu.group);
    h.occ[seat] = false;
    h.orator = { h: hu, rig: hu.real ? findArms(hu.real.root) : null, seat, t: 0, rise: 0, name: MEMBERS[Math.floor(Math.random() * MEMBERS.length)] };
    this.drawScreen(h);
  }

  private gesture(o: NonNullable<House['orator']>, dt: number) {
    o.t += dt; o.rise = Math.min(1, o.rise + dt / 0.8);
    const hu = o.h, k = o.rise * o.rise * (3 - 2 * o.rise);
    hu.body.position.y = -0.42 * (1 - k);   // getting up from the seat
    hu.animate(dt, 0);
    if (!o.rig) return;
    const r = o.rig;
    hu.group.updateMatrixWorld(true);
    const W = (b: THREE.Object3D) => b.getWorldPosition(new THREE.Vector3());
    const hgt = hu.group.rotation.y, fwd = new THREE.Vector3(Math.cos(-hgt), 0, Math.sin(-hgt)), right = new THREE.Vector3(-fwd.z, 0, fwd.x), up = new THREE.Vector3(0, 1, 0);
    // talking hands: the right hand rises, opens out and comes back on the rhythm of the speech, never the same twice
    const a = Math.sin(o.t * 2.1) * 0.5 + Math.sin(o.t * 0.73 + 1) * 0.5, b = Math.sin(o.t * 1.3 + 2);
    const tgt = W(r.ua).addScaledVector(fwd, 0.36 + a * 0.08).addScaledVector(up, -0.12 + Math.max(0, a) * 0.22).addScaledVector(right, 0.12 + b * 0.1);
    armIK(r.ua, r.fa, r.hand, tgt, up.clone().negate().addScaledVector(right, 0.8), k);
    if (r.lua && r.lfa && r.lhand) {   // the other hand holds the notes at the waist
      const lt = W(r.lua).addScaledVector(fwd, 0.28).addScaledVector(up, -0.32).addScaledVector(right, 0.05);
      armIK(r.lua, r.lfa, r.lhand, lt, up.clone().negate().addScaledVector(right, -0.8), k);
    }
  }

  /* ---------------- security at the doors ---------------- */
  private buildSecurity() {
    const W = this.g.world, mat = (c: number, r = 0.6, m = 0) => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m });
    const grey = mat(0xb9bcbf, 0.45, 0.3), dark = mat(0x2b2f35, 0.5, 0.2), belt = mat(0x8c1c1c, 0.7), green = new THREE.MeshBasicMaterial({ color: 0x35ff7a });
    const box = (w: number, hgt: number, d: number, m: THREE.Material, x: number, y: number, z: number, ang: number) => {
      const o = new THREE.Mesh(new THREE.BoxGeometry(w, hgt, d), m); o.position.set(x, y, z); o.rotation.y = ang; o.castShadow = true; this.kit.add(o); return o;
    };
    const solid = (s: Solid) => W.addSolid(s);
    let n = 0;
    for (const po of this.estate.porches) {
      const ang = Math.atan2(-po.uz, po.ux), steps = po.big ? 7 : 4, top = 0.18 * steps;
      const at = (s: number, o: number): [number, number] => [po.x + po.ux * s + po.dx * o, po.z + po.uz * s + po.dz * o];
      const face = Math.atan2(po.dz, po.dx);   // looking out of the door
      if (po.big) {
        // ceremonial doors: two guards at attention on the top step, one walking the front
        for (const s of [-4.2, 4.2]) { const p = at(s, 2.4); this.guards.push({ p: null, x: p[0], z: p[1], h: face, y: top, leg: 0 }); }
      } else {
        // public entrance: two door-frame metal detectors, a baggage scanner with its screen, queue barriers
        for (const s of [-1.6, 1.6]) {
          const p = at(s, 2.2);
          for (const e of [-0.5, 0.5]) {
            const q: P2 = [p[0] + po.ux * e, p[1] + po.uz * e];
            box(0.12, 2.15, 0.62, grey, q[0], top + 1.075, q[1], ang);
            solid({ kind: 'circle', x: q[0], z: q[1], r: 0.25, top: top + 2.2 });
          }
          box(1.12, 0.24, 0.62, grey, p[0], top + 2.27, p[1], ang);
          const led = box(0.5, 0.04, 0.02, green, p[0] + po.dx * 0.32, top + 2.3, p[1] + po.dz * 0.32, ang); led.castShadow = false;
          this.guards.push({ p: null, ...(() => { const g = at(s + Math.sign(s) * 1.0, 1.7); return { x: g[0], z: g[1] }; })(), h: face + Math.sign(s) * 0.5, y: top, leg: 0 });
        }
        const xr = at(4.4, 2.0);
        box(0.95, 1.05, 2.4, dark, xr[0], top + 0.525, xr[1], Math.atan2(-po.dz, po.dx));
        box(0.7, 0.5, 0.04, mat(0x111111, 0.7), xr[0] + po.dx * 1.21, top + 0.8, xr[1] + po.dz * 1.21, ang);
        for (const o of [-1.6, 1.6]) box(0.6, 0.06, 0.8, grey, xr[0] + po.dx * o, top + 0.78, xr[1] + po.dz * o, Math.atan2(-po.dz, po.dx));
        const pts = [at(3.9, 0.2), at(4.9, 0.2), at(4.9, 3.8), at(3.9, 3.8)];
        solid({ kind: 'poly', pts, minx: Math.min(...pts.map((q) => q[0])), minz: Math.min(...pts.map((q) => q[1])), maxx: Math.max(...pts.map((q) => q[0])), maxz: Math.max(...pts.map((q) => q[1])), top: top + 1.1 });
        const desk = at(5.8, 1.2);
        box(0.6, 0.75, 1.0, dark, desk[0], top + 0.375, desk[1], ang);
        const mon = box(0.04, 0.32, 0.5, mat(0x0a0a0a, 0.3), desk[0] - po.ux * 0.15, top + 0.95, desk[1] - po.uz * 0.15, ang);
        mon.material = new THREE.MeshBasicMaterial({ color: 0x6fa8c8 });
        this.guards.push({ p: null, x: at(6.5, 1.2)[0], z: at(6.5, 1.2)[1], h: Math.atan2(-po.uz, -po.ux), y: top, leg: 0 });
        // queue barriers in front of the frames
        for (const s of [-2.6, 0, 2.6]) for (const o of [2.9, 3.6]) {
          const p = at(s, o);
          box(0.06, 0.95, 0.06, grey, p[0], top + 0.475, p[1], ang);
        }
        for (const s of [-2.6, 0, 2.6]) { const p = at(s, 3.25); box(0.03, 0.05, 0.7, belt, p[0], top + 0.9, p[1], ang); }
        // the sign
        const sg = at(-4.6, 3.0);
        box(0.05, 1.4, 0.05, dark, sg[0], top + 0.7, sg[1], ang);
        const cv = document.createElement('canvas'); cv.width = 256; cv.height = 128;
        const c = cv.getContext('2d')!; c.fillStyle = '#123d6b'; c.fillRect(0, 0, 256, 128); c.fillStyle = '#fff'; c.textAlign = 'center';
        c.font = 'bold 34px sans-serif'; c.fillText('सुरक्षा जांच', 128, 52); c.font = 'bold 26px sans-serif'; c.fillText('SECURITY CHECK', 128, 98);
        const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace;
        const sign = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.5), new THREE.MeshStandardMaterial({ map: t, roughness: 0.6 }));
        sign.position.set(sg[0] + po.dx * 0.04, top + 1.55, sg[1] + po.dz * 0.04); sign.rotation.y = Math.atan2(po.dx, po.dz); this.kit.add(sign);
      }
      // a guard walking the front of the porch, on the ground below the steps
      if (n++ % 1 === 0) {
        const a = at(-po.W / 2 - 3, po.D + 4.5), b = at(po.W / 2 + 3, po.D + 4.5);
        this.guards.push({ p: null, x: a[0], z: a[1], h: 0, y: 0.06, patrol: [a, b], leg: 0 });
      }
    }
  }

  private staffGuard(gd: Assembly['guards'][number]) {
    const host = this.g;
    if (gd.p && !gd.p.dead) return;
    // only (re)appears where nobody is looking
    if (!host.hiddenAt(gd.x, gd.z, 160)) return;
    const p = new Ped();
    if (!p.placeAt(host.world, gd.x, gd.z)) return;
    p.x = gd.x; p.z = gd.z; p.y = gd.y; p.h = gd.h; p.away = true;
    p.cop = true; p.armed = true; p.brave = true; p.hp = 150; p.job = 'Parliament Security';
    p.human.setDress('security');
    host.peds.push(p); host.scene.add(p.human.group); p.sync();
    gd.p = p;
    this.duty(gd);
  }
  /** on post: stand watch; on patrol: walk the front, pause at each end and look around */
  private duty(gd: Assembly['guards'][number]) {
    const p = gd.p!;
    if (gd.patrol) {
      const [x, z] = gd.patrol[gd.leg % 2];
      p.task = { kind: 'walk', x, z, speed: 1.2, then: () => {
        gd.leg++;
        p.task = { kind: 'stand', x: p.x, z: p.z, h: p.h + Math.PI / 2, t: 3 + Math.random() * 4, then: () => this.duty(gd) };
      } };
    } else p.task = { kind: 'stand', x: gd.x, z: gd.z, h: gd.h };
  }

  /* ---------------- every frame ---------------- */
  update(dt: number) {
    const cam = this.g.camera.position;
    for (const gd of this.guards) {
      if (!gd.p || gd.p.dead) { gd.p = null; if (Math.random() < dt * 2) this.staffGuard(gd); continue; }
      const p = gd.p;
      if (p.task || p.down > 0 || p.copState || p.fleeT > 0 || p.runT > 0 || p.angryT > 0) continue;
      // trouble over: back to the post
      const home = gd.patrol ? gd.patrol[0] : [gd.x, gd.z];
      p.task = { kind: 'walk', x: home[0], z: home[1], speed: 1.4, then: () => { p.y = gd.y; this.duty(gd); } };
    }
    let inside: House | null = null;
    for (const h of this.houses) {
      const d = Math.hypot(h.cx - cam.x, h.cz - cam.z);
      const isIn = pointInPoly(cam.x, cam.z, h.c.room);
      const near = isIn || d < 42;   // drawn only from inside the House or its doors / galleries
      if (isIn) inside = h;
      if (!near) {
        if (h.shown) { h.shown = false; for (const v of h.variants) for (const im of [...v.near, ...v.far]) im.count = 0; }
        h.fillT -= dt;
        if (h.fillT <= 0) { h.fillT = 5; this.setOccupancy(h, this.target(h), true); }
        if (h.orator && !this.phase(h).sitting) this.newOrator(h);
        continue;
      }
      h.shown = true;
      // seats fill and empty with the sitting (out of sight)
      h.fillT -= dt;
      if (h.fillT <= 0) { h.fillT = isIn ? 1.2 : 0.4; this.setOccupancy(h, this.target(h), !isIn && this.g.hiddenAt(h.cx, h.cz, 400)); }
      // a new speaker every 30-60 s while the House sits
      const sitting = this.phase(h).sitting;
      if (sitting && (!h.orator || h.orator.t > 30 + (h.orator.seat % 30))) this.newOrator(h);
      else if (!sitting && h.orator) this.newOrator(h);
      if (h.orator) this.gesture(h.orator, dt);
      for (const m of h.marshals) m.animate(dt, 0);
      h.lodT -= dt;
      if (h.lodT <= 0) { h.lodT = 0.35; this.updateLod(h); }
      if (Math.floor(this.g.t) % 5 === 0 && Math.floor(this.g.t - dt) % 5 !== 0) this.drawScreen(h);
    }
    this.updateSound(inside, dt);
  }

  /** The chamber's sound: a murmur that rises with the number of members, and the member speaking on the PA. */
  private updateSound(h: House | null, dt: number) {
    const S = this.g.sound, ctx = S.ctx;
    if (!ctx || !S.master) return;
    if (!this.audio) {
      if (!h) return;
      const len = ctx.sampleRate * 2, buf = ctx.createBuffer(1, len, ctx.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 480; bp.Q.value = 0.8;
      const murmur = ctx.createGain(); murmur.gain.value = 0;
      src.connect(bp).connect(murmur).connect(S.master); src.start();
      // a voice on the PA: a buzzing source through two moving formants, chopped into syllables
      const osc = ctx.createOscillator(); osc.type = 'sawtooth'; osc.frequency.value = 128;
      const f1 = ctx.createBiquadFilter(); f1.type = 'bandpass'; f1.frequency.value = 650; f1.Q.value = 4;
      const f2 = ctx.createBiquadFilter(); f2.type = 'bandpass'; f2.frequency.value = 1700; f2.Q.value = 6;
      const syl = ctx.createGain(); syl.gain.value = 0;
      const voice = ctx.createGain(); voice.gain.value = 0;
      osc.connect(f1).connect(syl); osc.connect(f2).connect(syl); syl.connect(voice).connect(S.master); osc.start();
      this.audio = { murmur, voice, syl };
      (this.audio as unknown as { osc: OscillatorNode; f1: BiquadFilterNode; f2: BiquadFilterNode }).osc = osc;
      Object.assign(this.audio, { f1, f2, osc });
    }
    const A = this.audio as { murmur: GainNode; voice: GainNode; syl: GainNode; osc: OscillatorNode; f1: BiquadFilterNode; f2: BiquadFilterNode };
    const now = ctx.currentTime;
    const crowd = h ? 0.05 + 0.13 * (h.present / Math.max(1, h.c.seats.length)) : 0;
    A.murmur.gain.setTargetAtTime(crowd, now, 0.5);
    const talking = !!h?.orator && this.phase(h).sitting;
    A.voice.gain.setTargetAtTime(talking ? 0.35 : 0, now, 0.3);
    if (talking && Math.random() < dt * 7) {   // next syllable: pitch, vowel and loudness all wander
      A.syl.gain.setTargetAtTime(Math.random() < 0.18 ? 0 : 0.3 + Math.random() * 0.5, now, 0.03);
      A.osc.frequency.setTargetAtTime(110 + Math.random() * 45, now, 0.05);
      A.f1.frequency.setTargetAtTime(400 + Math.random() * 500, now, 0.04);
      A.f2.frequency.setTargetAtTime(1100 + Math.random() * 1100, now, 0.04);
    }
    void angleDiff;
  }
}
