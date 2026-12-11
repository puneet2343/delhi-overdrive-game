/**
 * Life around the Houses (Parliament, phase 2):
 *  - ministers at work in their offices off the foyers (a staffer with them, now and then a visitor),
 *  - the media point by the Makar Dwar: a member briefing the press, reporters holding out their channel mics,
 *    camera operators at their tripods,
 *  - the press gallery above the chair and the visitors' galleries of both Houses, filled,
 *  - the Secretariat's staff, officials and members walking between the foyers, the hall, the lobbies and the offices.
 * Everything is drawn and moved only when the camera is near it.
 */
import * as THREE from 'three';
import { Human } from './people';
import { seatedHuman, humanModel, findArms, armIK, castNames, type ArmRig } from './models';
import { seatedBake, seatedClock, wearOutfit, isFemale, sizeTo, sariDrape, mpLook, staffLook, civilLook, type Outfit, type Look } from './attire';
import type { Estate } from './parliament';
import type { Wing, WingRoom, Seat } from './wings';
import type { World } from './world';
import { pointInPoly, type P2 } from './util';

interface Host {
  scene: THREE.Scene; world: World; t: number; camera: THREE.PerspectiveCamera;
  hiddenAt(x: number, z: number, far?: number): boolean;
  assembly?: { houses: { shown: boolean; cx: number; cz: number }[] } | null;
}
const FLOOR = 0.13;
const V1 = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
const W = (b: THREE.Object3D) => b.getWorldPosition(new THREE.Vector3());

/** a person in a given look: a Human whose model is swapped to `name`, sized and dressed */
function person(name: string | null, o: Outfit | null, L?: number): Human | null;
function person(look: Look, L?: number): Human | null;
function person(a: string | null | Look, b?: Outfit | null | number, c?: number): Human | null {
  const look = a && typeof a === 'object' ? a : null;
  const name = look ? look.name : a as string | null, o = look ? look.o : b as Outfit | null, L = look ? b as number | undefined : c;
  Human.nextModel = name;   // built as this person straight away (not a random one first, then swapped)
  const hu = new Human();
  if (!hu.real) return null;
  if (name && hu.real.name !== name) {
    const r = humanModel(false, name);
    if (!r) return null;
    hu.body.remove(hu.real.root); hu.real = r; hu.body.add(r.root);
  }
  if (L) sizeTo(hu.real, L);
  if (o) {
    wearOutfit(hu.real.root, o);
    if (o.g === 'sari') {
      hu.real.root.updateMatrixWorld(true);
      hu.body.add(sariDrape(o, 1.65));
    }
  }
  return hu;
}
/** a hand-held channel microphone: handle, foam head, coloured cube with the channel's colour */
function handMic(color: number) {
  const g = new THREE.Group();
  const dark = new THREE.MeshStandardMaterial({ color: 0x151515, roughness: 0.6 });
  const h = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.014, 0.2, 8), dark); h.rotation.z = Math.PI / 2; h.position.x = -0.04; g.add(h);
  const b = new THREE.Mesh(new THREE.SphereGeometry(0.03, 10, 8), dark); b.position.x = 0.08; g.add(b);
  const c = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.06), new THREE.MeshStandardMaterial({ color, roughness: 0.5 })); c.position.x = 0.02; g.add(c);
  return g;
}

interface Walker { hu: Human; at: number; path: P2[]; pi: number; wait: number; speed: number; to: number; want?: number }
interface Office { c: P2; built: number; group: THREE.Group; staff: Human | null; visitor: THREE.Object3D | null; vt: number }
/** the people of one room off the corridors: seated copies (near and light sets), the staff on their feet */
interface RoomLife { r: WingRoom; wing: Wing; state: 0 | 1 | 2; group: THREE.Group; near: THREE.InstancedMesh[]; far: THREE.InstancedMesh[];
  todo: { look: PoolLook; seats: Seat[] }[]; staff: Human[]; standTodo: number }
interface PoolLook extends Look { L: number }

export class Precinct {
  private group = new THREE.Group();
  private gal: { group: THREE.Group; cx: number; cz: number }[] = [];
  private offices: Office[] = [];
  private media: {
    group: THREE.Group; speaker: Human | null; srig: ArmRig | null; reps: { hu: Human; rig: ArmRig | null; mic: THREE.Group; up: number }[];
    cams: { hu: Human; rig: ArmRig | null; h: number }[]; on: boolean; t: number; next: number;
  } | null = null;
  private walkers: Walker[] = [];
  private rooms: RoomLife[] = [];
  private pools: Record<'member' | 'staff' | 'civil', PoolLook[]> | null = null;
  private warm: [PoolLook, 'desk' | 'lap'][] | null = null; private warmT = 0;
  private paths = new Map<string, P2[] | null>();
  private queue: [number, number][] = [];
  private job: { a: number; b: number; it: Generator<void, P2[] | null> } | null = null;
  private centre: P2 = [0, 0]; private hired = 0;
  buildMs = 0;
  constructor(private g: Host, private estate: Estate) {}

  build() {
    const t0 = performance.now(), E = this.estate, names = castNames('mp');
    if (!names.length) return;
    this.g.scene.add(this.group);
    const sp = E.staffSpots.map((s) => s.p);
    if (sp.length) this.centre = [sp.reduce((a, p) => a + p[0], 0) / sp.length, sp.reduce((a, p) => a + p[1], 0) / sp.length];
    this.buildGalleries(names);
    for (const o of E.offices) { const g = new THREE.Group(); g.visible = false; this.group.add(g); this.offices.push({ c: o.c, built: 0, group: g, staff: null, visitor: null, vt: 0 }); }
    this.buildMedia(names);
    for (const w of E.wings) for (const r of w.rooms) if (r.seats.length || r.stand.length) {
      const g = new THREE.Group(); g.visible = false; this.group.add(g);
      this.rooms.push({ r, wing: w, state: 0, group: g, near: [], far: [], todo: [], staff: [], standTodo: r.stand.length });
    }
    this.buildMs = performance.now() - t0;
  }

  /* ---------------- galleries: instanced seated people (the light copies), per House ---------------- */
  private buildGalleries(names: string[]) {
    const E = this.estate;
    for (const c of E.chambers) {
      const seats = E.galleries.filter((s) => pointInPoly(s.x, s.z, c.room));
      if (!seats.length) continue;
      const group = new THREE.Group(); group.visible = false; this.group.add(group);
      const NV = 10, vars: { name: string; o: Outfit | null; L: number }[] = [];
      for (let i = 0; i < NV; i++) {
        // the press in everyday clothes, visitors in their best (sarees, kurtas)
        const { name, o } = i < 4 ? civilLook(Math.random, i === 3) : i < 6 ? staffLook() : mpLook(Math.random, i % 2 === 0);
        vars.push({ name, o, L: (isFemale(name) ? 0.56 : 0.6) * [0.96, 1, 1.04][Math.floor(Math.random() * 3)] });
      }
      const pick = seats.map((s) => (Math.random() < (s.press ? 0.72 : 0.5) ? Math.floor(Math.random() * NV) : -1));
      const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(1, 1, 1);
      vars.forEach((v, vi) => {
        const mine = seats.filter((_, i) => pick[i] === vi);
        if (!mine.length) return;
        for (const part of seatedBake(v.name, v.o, v.L)) {
          const im = new THREE.InstancedMesh(part.far, part.mat, mine.length);
          mine.forEach((s, k) => {
            Q.setFromAxisAngle(UP, Math.atan2(-s.fz, s.fx));
            M.compose(V1.set(s.x, s.y + 0.06 - 0.6, s.z), Q, S);
            im.setMatrixAt(k, M);
          });
          im.frustumCulled = false; im.castShadow = false;
          group.add(im);
        }
      });
      this.gal.push({ group, cx: c.S[0], cz: c.S[1] });
    }
  }

  /* ---------------- offices: built the first time the camera comes near ---------------- */
  private buildOffice(i: number, names: string[]) {
    const o = this.estate.offices[i], of = this.offices[i];
    of.built++;
    const ml = mpLook(Math.random, i % 3 === 1);
    if (ml.o && ml.o.g === 'kurta') ml.o = { ...ml.o, g: 'jacket' };   // ministers at the desk: Nehru jacket
    const minister = of.built === 1 ? seatedHuman('desk', 0.6, false, ml.name) : null;
    if (minister) {
      wearOutfit(minister.children[0], ml.o);
      minister.position.set(o.seat[0], FLOOR, o.seat[1]); minister.rotation.y = o.face;
      of.group.add(minister);
    }
    // the private secretary standing by the desk with the day's files
    if (of.built !== 2) return;
    const st = person(staffLook(Math.random, i % 3 === 2));
    if (st) {
      st.group.position.set(o.staff[0], FLOOR, o.staff[1]);
      st.group.rotation.y = -Math.atan2(o.seat[1] - o.staff[1], o.seat[0] - o.staff[0]);
      of.group.add(st.group); of.staff = st;
    }
  }
  /** a visitor in one of the chairs across the desk, coming and going (swapped only while nobody looks in) */
  private officeVisitor(i: number, names: string[], on: boolean) {
    const o = this.estate.offices[i], of = this.offices[i];
    if (of.visitor) { of.group.remove(of.visitor); of.visitor = null; }
    if (!on) return;
    const vl = Math.random() < 0.6 ? mpLook() : civilLook();
    const v = seatedHuman('desk', 0.6, false, vl.name);
    if (!v) return;
    wearOutfit(v.children[0], vl.o);
    const p = o.visit[Math.floor(Math.random() * o.visit.length)];
    v.position.set(p[0], FLOOR - 0.08, p[1]); v.rotation.y = -Math.atan2(o.n[1], o.n[0]);
    of.group.add(v); of.visitor = v;
  }

  /* ---------------- rooms off the corridors (committee rooms, library, cafeteria, press room, lounges) ---------------- */
  private pool() {
    if (this.pools) return this.pools;
    const sz = (l: Look): PoolLook => ({ ...l, L: (isFemale(l.name) ? 0.56 : 0.6) * [0.96, 1, 1.04][Math.floor(Math.random() * 3)] });
    return (this.pools = {
      member: Array.from({ length: 10 }, (_, i) => sz(mpLook(Math.random, i % 3 === 0))),
      staff: Array.from({ length: 4 }, (_, i) => sz(staffLook(Math.random, i === 0))),
      civil: Array.from({ length: 5 }, (_, i) => sz(civilLook(Math.random, i === 4))),
    });
  }
  /** who sits where: decided once, the first time the camera comes near (a committee not meeting stays empty) */
  private planRoom(rl: RoomLife) {
    const r = rl.r, P = this.pool();
    const fill = r.kind === 'committee' ? (r.no % 3 === 2 ? 0 : 0.85) : r.kind === 'library' ? 0.4 : r.kind === 'cafeteria' ? 0.45 : r.kind === 'press' ? 0.6 : 0.85;
    const by = new Map<PoolLook, Seat[]>();
    for (const s of r.seats) {
      const always = r.kind === 'committee' && fill > 0 && (s.role === 'chair' || s.role === 'staff');
      if (!always && Math.random() >= fill) continue;
      const list = s.role === 'staff' ? P.staff : s.role === 'civil' ? P.civil : P.member;
      const look = list[Math.floor(Math.random() * list.length)];
      if (!by.has(look)) by.set(look, []);
      by.get(look)!.push(s);
    }
    rl.todo = [...by].map(([look, seats]) => ({ look, seats }));
    if (r.kind === 'committee' && fill === 0) rl.standTodo = 0;
  }
  /** one look's seats of a room: its seated copies, both the full and the light set */
  private seatGroup(rl: RoomLife, look: PoolLook, seats: Seat[]) {
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(1, 1, 1);
    for (const lap of [false, true]) {
      const mine = seats.filter((s) => !!s.lap === lap);
      if (!mine.length) continue;
      for (const part of seatedBake(look.name, look.o, look.L, 0.6, lap ? 'lap' : 'desk')) for (const far of [false, true]) {
        const im = new THREE.InstancedMesh(far ? part.far : part.mid, part.mat, mine.length);
        mine.forEach((s, k) => {
          Q.setFromAxisAngle(UP, Math.atan2(-s.fz, s.fx));
          M.compose(V1.set(s.x, s.y + 0.06 - 0.6, s.z), Q, S);
          im.setMatrixAt(k, M);
        });
        im.castShadow = false; im.visible = far;
        (far ? rl.far : rl.near).push(im); rl.group.add(im);
      }
    }
  }
  /** bake the pool's seated people ahead, one every 0.3 s while the camera is around (no hitch at a room's door) */
  private prewarm(dt: number) {
    if ((this.warmT -= dt) > 0) return;
    this.warmT = 0.3;
    if (!this.warm) { const P = this.pool(); this.warm = [...P.member.map((l) => [l, 'desk'] as [PoolLook, 'desk']), ...P.staff.map((l) => [l, 'desk'] as [PoolLook, 'desk']),
      ...P.civil.map((l) => [l, 'desk'] as [PoolLook, 'desk']), ...P.member.map((l) => [l, 'lap'] as [PoolLook, 'lap'])]; }
    const w = this.warm.shift();
    if (w) seatedBake(w[0].name, w[0].o, w[0].L, 0.6, w[1]);
  }
  /** the wing corridor or room the camera is in, if any (set each frame) */
  private at: { w: Wing; room: WingRoom | null } | null = null;
  private locate(cam: THREE.Vector3) {
    this.at = null;
    for (const w of this.estate.wings) {
      if (pointInPoly(cam.x, cam.z, w.rect)) { this.at = { w, room: null }; return; }
      for (const r of w.rooms) if (pointInPoly(cam.x, cam.z, r.rect)) { this.at = { w, room: r }; return; }
    }
  }
  private inWing(x: number, z: number, w: Wing) { return pointInPoly(x, z, w.rect) || w.rooms.some((r) => pointInPoly(x, z, r.rect)); }
  private updateRooms(dt: number, cam: THREE.Vector3) {
    if (this.warm === null || this.warm.length) this.prewarm(dt);
    let work = 0;
    for (const rl of this.rooms) {
      const r = rl.r, d = Math.hypot(cam.x - r.c[0], cam.z - r.c[1]);
      if (d < 32 && work === 0) {
        if (rl.state === 0) { this.planRoom(rl); rl.state = 1; work++; }
        else if (rl.todo.length) { const t = rl.todo.shift()!; this.seatGroup(rl, t.look, t.seats); work++; }
        else if (rl.standTodo > 0) {
          const st = r.stand[r.stand.length - rl.standTodo--], hu = person(staffLook(Math.random, r.kind === 'library'));
          if (hu) { hu.group.position.set(st.p[0], FLOOR, st.p[1]); hu.group.rotation.y = -Math.atan2(st.f[1], st.f[0]); rl.group.add(hu.group); rl.staff.push(hu); }
          work++;
        } else rl.state = 2;
      }
      // walls all round: seen from inside it, at its door, or through its door from its own corridor
      const inside = pointInPoly(cam.x, cam.z, r.rect) || Math.hypot(cam.x - r.door[0], cam.z - r.door[1]) < 3;
      rl.group.visible = inside || (d < 24 && this.at?.w === rl.wing && !this.at.room);
      if (!rl.group.visible) continue;
      // fuller copies only when the camera is in the room (or at its door), the light copies otherwise
      for (const im of rl.near) im.visible = inside;
      for (const im of rl.far) im.visible = !inside;
      for (const hu of rl.staff) hu.animate(dt, 0);
    }
  }

  /* ---------------- the media point ---------------- */
  private buildMedia(names: string[]) {
    const m = this.estate.media;
    if (!m) return;
    const group = new THREE.Group(); group.visible = false; this.group.add(group);
    const reps: NonNullable<Precinct['media']>['reps'] = [], cams: NonNullable<Precinct['media']>['cams'] = [];
    const colors = [0xd32f2f, 0x1565c0, 0xf9a825, 0x2e7d32, 0x6a1b9a, 0xef6c00];
    m.reporters.forEach((r, i) => {
      Human.nextModel = civilLook(Math.random, i % 3 === 1).name || null;
      const hu = new Human();           // the press in their own everyday clothes
      if (!hu.real) return;
      hu.group.position.set(r.x, 0.06, r.z); hu.group.rotation.y = -r.h;
      const mic = handMic(colors[i % colors.length]); group.add(hu.group, mic);
      reps.push({ hu, rig: findArms(hu.real.root), mic, up: 0 });
    });
    for (const c of m.cams) {
      Human.nextModel = civilLook(Math.random, false).name || null;   // camera crews
      const hu = new Human();
      if (!hu.real) continue;
      hu.group.position.set(c.x, 0.06, c.z); hu.group.rotation.y = -c.h;
      group.add(hu.group);
      cams.push({ hu, rig: findArms(hu.real.root), h: c.h });
    }
    const speaker = person(mpLook());
    if (speaker) {
      speaker.group.position.set(m.speaker[0], 0.06, m.speaker[1]);
      speaker.group.rotation.y = -Math.atan2(m.dz, m.dx);
      speaker.group.visible = false;
      group.add(speaker.group);
    }
    this.media = { group, speaker, srig: speaker?.real ? findArms(speaker.real.root) : null, reps, cams, on: false, t: 0, next: 4 };
  }
  private updateMedia(dt: number, near: boolean) {
    const M = this.media!, m = this.estate.media!;
    M.t += dt;
    // a member comes out to brief the press for a minute or two, then goes back in
    M.next -= dt;
    if (M.next <= 0 && M.speaker) {
      M.on = !M.on; M.t = 0;
      M.next = M.on ? 60 + Math.random() * 70 : 35 + Math.random() * 50;
      M.speaker.group.visible = M.on;
    }
    if (!near) return;
    const t = this.g.t;
    if (M.on && M.speaker) {
      M.speaker.animate(dt, 0);
      const r = M.srig;
      if (r) {
        M.speaker.group.updateMatrixWorld(true);
        const fwd = V1.set(1, 0, 0).applyQuaternion(M.speaker.group.quaternion).clone(), right = new THREE.Vector3(0, 0, 1).applyQuaternion(M.speaker.group.quaternion);
        const s1 = Math.sin(t * 2.1) * 0.5 + Math.sin(t * 0.73 + 1) * 0.5;
        const tgt = W(r.ua).addScaledVector(fwd, 0.34 + s1 * 0.08).addScaledVector(UP, -0.16 + Math.max(0, s1) * 0.22).addScaledVector(right, 0.14);
        armIK(r.ua, r.fa, r.hand, tgt, UP.clone().negate().addScaledVector(right, 0.8), Math.min(1, M.t / 0.8));
      }
    }
    const mouth = new THREE.Vector3(m.speaker[0], 1.55, m.speaker[1]);
    for (const rp of M.reps) {
      rp.hu.animate(dt, 0);
      // while someone is speaking, the arm goes out over the barricade with the mic towards them
      rp.up += ((M.on ? 1 : 0) - rp.up) * Math.min(1, dt * 1.5);
      const r = rp.rig;
      rp.hu.group.updateMatrixWorld(true);
      if (r && rp.up > 0.02) {
        const sh = W(r.ua), dir = mouth.clone().sub(sh); dir.y = 0; dir.normalize();
        const tgt = sh.clone().addScaledVector(dir, 0.55).addScaledVector(UP, -0.02 + Math.sin(t * 0.6 + rp.hu.phase) * 0.02);
        const right = new THREE.Vector3(0, 0, 1).applyQuaternion(rp.hu.group.quaternion);
        armIK(r.ua, r.fa, r.hand, tgt, UP.clone().negate().addScaledVector(right, 0.7), rp.up);
      }
      if (r) {   // the mic sits in the hand, its head towards the speaker (or hanging down at the side)
        const hp = W(r.hand), to = rp.up > 0.5 ? mouth.clone().sub(hp).normalize() : V1.set(0.15, -1, 0).normalize();
        rp.mic.position.copy(hp).addScaledVector(to, 0.07);
        rp.mic.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), to);
      }
    }
    for (const c of M.cams) {
      c.hu.animate(dt, 0);
      const r = c.rig;
      if (!r) continue;
      c.hu.group.updateMatrixWorld(true);
      const fw = new THREE.Vector3(Math.cos(c.h), 0, Math.sin(c.h)), right = new THREE.Vector3(0, 0, 1).applyQuaternion(c.hu.group.quaternion);
      const sh = W(r.ua), base = c.hu.group.position;
      // right hand on the pan bar (back of the head, low), left on the lens; never above the shoulder
      const pan = new THREE.Vector3(base.x, Math.min(sh.y - 0.22, 1.2), base.z).addScaledVector(fw, 0.3).addScaledVector(right, 0.2);
      armIK(r.ua, r.fa, r.hand, pan, UP.clone().negate().addScaledVector(right, 0.8), 1);
      if (r.lua && r.lfa && r.lhand) {
        const lens = new THREE.Vector3(base.x, Math.min(sh.y - 0.08, 1.38), base.z).addScaledVector(fw, 0.62).addScaledVector(right, -0.06);
        armIK(r.lua, r.lfa, r.lhand, lens, UP.clone().negate().addScaledVector(right, -0.8), 1);
      }
    }
  }

  /* ---------------- staff walking the corridors ---------------- */
  /** A* over a 0.5 m grid of the building, then string-pulled; cached per pair of spots */
  private *findPath(a: P2, b: P2): Generator<void, P2[] | null> {
    const world = this.g.world, cs = 0.5, r = 0.3;
    const minx = Math.min(a[0], b[0]) - 40, minz = Math.min(a[1], b[1]) - 40, maxx = Math.max(a[0], b[0]) + 40, maxz = Math.max(a[1], b[1]) + 40;
    const Wd = Math.ceil((maxx - minx) / cs), Hd = Math.ceil((maxz - minz) / cs), N = Wd * Hd;
    if (N > 400000) return null;
    const idx = (x: number, z: number) => Math.floor((z - minz) / cs) * Wd + Math.floor((x - minx) / cs);
    const s0 = idx(a[0], a[1]), g0 = idx(b[0], b[1]);
    const blk = new Int8Array(N).fill(-1), cost = new Float32Array(N).fill(Infinity), from = new Int32Array(N).fill(-1);
    const free = (i: number) => {
      if (i === s0 || i === g0) return true;
      if (blk[i] < 0) blk[i] = world.solidAt(minx + ((i % Wd) + 0.5) * cs, minz + (Math.floor(i / Wd) + 0.5) * cs, r) ? 1 : 0;
      return blk[i] === 0;
    };
    const gx = g0 % Wd, gz = Math.floor(g0 / Wd);
    const heap: number[] = [], hf: number[] = [];
    const push = (i: number, f: number) => {
      heap.push(i); hf.push(f);
      let k = heap.length - 1;
      while (k > 0) { const p = (k - 1) >> 1; if (hf[p] <= hf[k]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; [hf[p], hf[k]] = [hf[k], hf[p]]; k = p; }
    };
    const pop = () => {
      const top = heap[0], li = heap.pop()!, lf = hf.pop()!;
      if (heap.length) {
        heap[0] = li; hf[0] = lf;
        let k = 0;
        for (;;) {
          const l = 2 * k + 1, rr = l + 1; let m = k;
          if (l < heap.length && hf[l] < hf[m]) m = l;
          if (rr < heap.length && hf[rr] < hf[m]) m = rr;
          if (m === k) break;
          [heap[m], heap[k]] = [heap[k], heap[m]]; [hf[m], hf[k]] = [hf[k], hf[m]]; k = m;
        }
      }
      return top;
    };
    cost[s0] = 0; push(s0, 0);
    let n = 0;
    while (heap.length && n++ < 90000) {
      if (n % 400 === 0) yield;
      const i = pop();
      if (i === g0) break;
      const x = i % Wd, z = Math.floor(i / Wd);
      for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
        if (!dx && !dz) continue;
        const nx = x + dx, nz = z + dz;
        if (nx < 0 || nz < 0 || nx >= Wd || nz >= Hd) continue;
        const j = nz * Wd + nx;
        if (!free(j)) continue;
        if (dx && dz && (!free(z * Wd + nx) || !free(nz * Wd + x))) continue;
        const c = cost[i] + (dx && dz ? 1.414 : 1);
        if (c < cost[j]) { cost[j] = c; from[j] = i; push(j, c + Math.hypot(nx - gx, nz - gz)); }
      }
    }
    if (from[g0] < 0) return null;
    const raw: P2[] = [];
    for (let i = g0; i >= 0; i = from[i]) raw.push([minx + ((i % Wd) + 0.5) * cs, minz + (Math.floor(i / Wd) + 0.5) * cs]);
    raw.reverse(); raw[0] = a; raw[raw.length - 1] = b;
    const sees = (p: P2, q: P2) => {
      const L = Math.hypot(q[0] - p[0], q[1] - p[1]);
      for (let s = 0.4; s < L; s += 0.4) if (world.solidAt(p[0] + ((q[0] - p[0]) * s) / L, p[1] + ((q[1] - p[1]) * s) / L, r)) return false;
      return true;
    };
    const out: P2[] = [a];
    let k = 0;
    while (k < raw.length - 1) {
      let j = raw.length - 1;
      while (j > k + 1 && !sees(raw[k], raw[j])) { j--; if (j % 8 === 0) yield; }
      out.push(raw[j]); k = j;
    }
    return out;
  }
  private route(a: number, b: number): P2[] | null | undefined {
    const key = a + '-' + b;
    if (this.paths.has(key)) return this.paths.get(key);
    if (!this.queue.some((q) => q[0] === a && q[1] === b)) this.queue.push([a, b]);
    return undefined;
  }
  /** the staff come on duty one a frame (each person takes a few milliseconds to make) */
  private spawnWalker(names: string[]) {
    const S = this.estate.staffSpots;
    if (S.length < 2) return;
    {
      const i = this.hired - 1;
      const hu = person(i < 4 ? staffLook() : i < 6 ? staffLook(Math.random, true) : mpLook());
      if (!hu) return;
      const at = i % S.length;
      hu.group.position.set(S[at].p[0], FLOOR, S[at].p[1]);
      this.group.add(hu.group);
      this.walkers.push({ hu, at, path: [], pi: 0, wait: 1 + Math.random() * 6, speed: 1.1 + Math.random() * 0.3, to: -1 });
    }
  }
  private updateWalkers(dt: number, cam: THREE.Vector3) {
    const S = this.estate.staffSpots;
    for (const w of this.walkers) {
      const g = w.hu.group;
      // from a wing: only the ones in it (the rest are behind walls)
      const seen = Math.hypot(g.position.x - cam.x, g.position.z - cam.z) < 70 && (!this.at || this.inWing(g.position.x, g.position.z, this.at.w));
      g.visible = seen;
      if (w.to < 0) {
        w.wait -= dt;
        if (seen) w.hu.animate(dt, 0);
        if (w.wait > 0) continue;
        // where next: another spot, preferably a different kind of place
        // a way still being worked out: wait for that one (asking for a new place every time only grew the queue,
        // and the path searches then ran every frame for minutes)
        const b = w.want ?? Math.floor(Math.random() * S.length);
        if (b === w.at) continue;
        const p = this.route(w.at, b);
        if (p === undefined) { w.want = b; w.wait = 0.5; continue; }
        w.want = undefined;
        if (!p) { w.wait = 2; continue; }
        w.to = b; w.path = p; w.pi = 1;
        continue;
      }
      const tgt = w.path[w.pi];
      const dx = tgt[0] - g.position.x, dz = tgt[1] - g.position.z, d = Math.hypot(dx, dz);
      const sp = w.speed * (w.pi === w.path.length - 1 ? Math.min(1, 0.35 + d) : 1);
      if (d < 0.08 || d < sp * dt) {
        g.position.x = tgt[0]; g.position.z = tgt[1];
        if (++w.pi >= w.path.length) { w.at = w.to; w.to = -1; w.wait = 4 + Math.random() * 10; }
      } else {
        g.position.x += (dx / d) * sp * dt; g.position.z += (dz / d) * sp * dt;
        let dh = -Math.atan2(dz, dx) - g.rotation.y;
        while (dh > Math.PI) dh -= 2 * Math.PI; while (dh < -Math.PI) dh += 2 * Math.PI;
        g.rotation.y += dh * Math.min(1, dt * 7);
      }
      g.position.y = FLOOR;
      if (seen) w.hu.animate(dt, w.to >= 0 ? sp : 0);
    }
  }

  /* ---------------- every frame ---------------- */
  update(dt: number) {
    seatedClock.value = this.g.t;
    if (!this.estate.chambers.length) return;
    const cam = this.g.camera.position, names = castNames('mp');
    const dC = Math.hypot(cam.x - this.centre[0], cam.z - this.centre[1]);
    if (dC < 160) this.locate(cam); else this.at = null;
    // galleries: with their House (drawn from inside it or at its doors), else from close by
    const H = this.g.assembly?.houses;
    for (const gl of this.gal) gl.group.visible = H ? H.some((h) => h.shown && Math.hypot(h.cx - gl.cx, h.cz - gl.cz) < 60) : Math.hypot(cam.x - gl.cx, cam.z - gl.cz) < 45;
    // offices: built on the first visit, drawn when the camera is close
    let builds = 0;
    this.offices.forEach((of, i) => {
      const d = Math.hypot(cam.x - of.c[0], cam.z - of.c[1]);
      if (d < 30 && of.built < 2 && builds++ === 0) this.buildOffice(i, names);   // one person a frame
      of.group.visible = d < 16;
      if (of.group.visible) of.staff?.animate(dt, 0);
      of.vt -= dt;
      if (of.vt <= 0 && d > 18 && d < 70 && builds++ === 0) { of.vt = 40 + Math.random() * 60; if (of.built >= 2) this.officeVisitor(i, names, Math.random() < 0.6); }
    });
    if (this.rooms.length && dC < 140) this.updateRooms(dt, cam);
    else for (const rl of this.rooms) rl.group.visible = false;
    // the media point
    if (this.media) {
      const m = this.estate.media!;
      const d = Math.hypot(cam.x - m.mic[0], cam.z - m.mic[1]);
      this.media.group.visible = d < 110 && !this.at;   // out on the lawns: not seen from a wing's rooms
      this.updateMedia(dt, d < 70);
    }
    // corridor staff: hired when the camera first comes near the building, moved while it is near
    if (dC < 160) {
      if (this.hired < 9) { this.hired++; this.spawnWalker(names); }
      // path searches run a slice at a time (about 1.5 ms a frame)
      if (!this.job) { const q = this.queue.shift(); if (q) { const S = this.estate.staffSpots; this.job = { a: q[0], b: q[1], it: this.findPath(S[q[0]].p, S[q[1]].p) }; } }
      const t0 = performance.now();
      while (this.job && performance.now() - t0 < 1.5) {
        const r = this.job.it.next();
        if (r.done) { const j = this.job; this.paths.set(j.a + '-' + j.b, r.value); this.paths.set(j.b + '-' + j.a, r.value ? [...r.value].reverse() : null); this.job = null; }
      }
      this.updateWalkers(dt, cam);
    } else for (const w of this.walkers) w.hu.group.visible = false;
  }
}
