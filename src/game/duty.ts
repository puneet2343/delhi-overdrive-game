/**
 * People with a job to do. Police pickets (naka) with yellow Delhi Police barricades and a red-and-blue chowki,
 * officers on guard at the Parliament gates, patrol cars that pull over so the crew can stand watch, drivers who
 * park and step out on an errand, delivery partners dropping off an order, and app cabs picking up a passenger.
 * Everyone gets in and out of vehicles through a door, the same way the player does.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Ped, Task } from './people';
import { Vehicle } from './vehicles';
import { edgePose, Traffic, Police } from './traffic';
import type { World, GEdge, Solid } from './world';
import type { Dress } from './models';
import { angleDiff, pick } from './util';
import { Cabin, cabin, allWays, frontWays, wayClear, wayWorld, approachPoint, outward, makeSitter, lookLike, rideExit, type Way } from './carseat';

interface Host {
  scene: THREE.Scene; world: World; traffic: Traffic; police: Police; peds: Ped[]; t: number;
  player: { x: number; z: number; vehicle: Vehicle | null };
  cabin: Cabin;
}
type Spot = { x: number; z: number; h: number };
interface Post {
  kind: 'naka' | 'gate'; name: string; x: number; z: number;
  spots: Spot[]; officers: Ped[]; carSpot?: Spot; car?: Vehicle;
  /** naka: where checked cars stop, and the travel direction there */
  stop?: { x: number; z: number; fx: number; fz: number; hw: number };
  check: { v: Vehicle; cop: Ped; phase: number; t: number } | null; cool: number; seen: WeakSet<Vehicle>;
}
type ErrKind = 'patrol' | 'errand' | 'deliver' | 'taxi';
interface Errand { v: Vehicle; kind: ErrKind; stage: number; t: number; crew: { p: Ped; door: string | null; driver: boolean }[]; out: number; giveUp: number }

const rect = (x: number, z: number, h: number, hl: number, hw: number): Solid => {
  const c = Math.cos(h), s = Math.sin(h);
  const pts: [number, number][] = [[hl, hw], [hl, -hw], [-hl, -hw], [-hl, hw]].map(([a, b]) => [x + a * c - b * s, z + a * s + b * c] as [number, number]);
  const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
  return { kind: 'poly', pts, minx: Math.min(...xs), maxx: Math.max(...xs), minz: Math.min(...zs), maxz: Math.max(...zs), top: 1.2 };
};
const faceTo = (fx: number, fz: number, tx: number, tz: number) => Math.atan2(tz - fz, tx - fx);

/* ---------------- props: barricades and the police booth ---------------- */
function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  draw(cv.getContext('2d')!);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
/** Delhi Police steel barricade board: yellow, black diagonal stripes top and bottom, DELHI POLICE in the middle */
function barricadeTex() {
  return canvasTex(512, 230, (g) => {
    g.fillStyle = '#f2c200'; g.fillRect(0, 0, 512, 230);
    g.save(); g.beginPath(); g.rect(0, 0, 512, 52); g.rect(0, 178, 512, 52); g.clip();
    g.fillStyle = '#111'; for (let x = -240; x < 560; x += 48) { g.beginPath(); g.moveTo(x, 230); g.lineTo(x + 24, 230); g.lineTo(x + 254, 0); g.lineTo(x + 230, 0); g.fill(); }
    g.restore();
    g.fillStyle = '#111'; g.fillRect(0, 50, 512, 4); g.fillRect(0, 176, 512, 4);
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = '#111'; g.font = '900 64px Arial, Helvetica, sans-serif'; g.fillText('DELHI POLICE', 256, 98);
    g.fillStyle = '#b3121b'; g.font = '700 40px "Nirmala UI", "Mangal", Arial, sans-serif'; g.fillText('दिल्ली पुलिस', 256, 148);
  });
}
function boothSignTex() {
  return canvasTex(512, 160, (g) => {
    g.fillStyle = '#1d3f95'; g.fillRect(0, 0, 512, 160);
    g.strokeStyle = '#fff'; g.lineWidth = 6; g.strokeRect(8, 8, 496, 144);
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '900 58px Arial, Helvetica, sans-serif'; g.fillText('POLICE', 256, 58);
    g.font = '700 34px "Nirmala UI", "Mangal", Arial, sans-serif'; g.fillText('पुलिस सहायता केंद्र', 256, 116);
  });
}
/** Pieces gathered per material and merged into one mesh each (a dozen barricades = a handful of draw calls). */
class Kit {
  parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  add(mat: THREE.Material, g: THREE.BufferGeometry, x: number, y: number, z: number, h: number, rx = 0) {
    const m = new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, -h, 0, 'YXZ')), new THREE.Vector3(1, 1, 1));
    const c = (g.index ? g.toNonIndexed() : g.clone()).applyMatrix4(m);
    if (!c.attributes.uv) c.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(c.attributes.position.count * 2), 2));
    let l = this.parts.get(mat); if (!l) this.parts.set(mat, l = []); l.push(c);
  }
  build(): THREE.Group {
    const out = new THREE.Group();
    for (const [mat, gs] of this.parts) {
      const g = mergeGeometries(gs, false); if (!g) continue;
      const m = new THREE.Mesh(g, mat); m.castShadow = true; m.receiveShadow = true; out.add(m);
    }
    return out;
  }
}

export class Duties {
  posts: Post[] = [];
  errands: Errand[] = [];
  private timers: { t: number; fn: () => void }[] = [];
  private nextErrand = 4;
  /** placement stats (for the test probe) */
  why = { cands: 0, solid: 0 };
  private kit = new Kit();
  private M = {
    board: new THREE.MeshStandardMaterial({ map: barricadeTex(), roughness: 0.55, metalness: 0.15 }),
    frame: new THREE.MeshStandardMaterial({ color: 0x2b2b2b, roughness: 0.5, metalness: 0.6 }),
    red: new THREE.MeshStandardMaterial({ color: 0xb3161d, roughness: 0.6 }),
    blue: new THREE.MeshStandardMaterial({ color: 0x1d3f95, roughness: 0.55 }),
    white: new THREE.MeshStandardMaterial({ color: 0xf1f0ea, roughness: 0.7 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x1b2530, roughness: 0.1, metalness: 0.5 }),
    sign: new THREE.MeshStandardMaterial({ map: boothSignTex(), roughness: 0.5, emissive: 0x111a33 }),
    lampR: new THREE.MeshBasicMaterial({ color: 0xff2a2a }), lampB: new THREE.MeshBasicMaterial({ color: 0x2a5bff }),
  };

  constructor(private g: Host) {}

  /* ---------------- building the pickets ---------------- */
  private barricade(x: number, z: number, h: number) {
    const K = this.kit, M = this.M;
    K.add(M.board, new THREE.BoxGeometry(0.05, 0.86, 2.0), x, 0.62, z, h);
    for (const s of [-1, 1]) {
      const lx = x - Math.sin(h) * s * 0.95, lz = z + Math.cos(h) * s * 0.95;
      K.add(M.frame, new THREE.BoxGeometry(0.06, 1.12, 0.06), lx, 0.56, lz, h);           // upright
      K.add(M.frame, new THREE.BoxGeometry(0.75, 0.05, 0.06), lx, 0.03, lz, h);           // foot
    }
    K.add(M.frame, new THREE.BoxGeometry(0.06, 0.05, 2.0), x, 1.08, z, h);                 // top rail
    this.g.world.addSolid(rect(x, z, h, 0.12, 1.0));
  }
  private booth(x: number, z: number, h: number) {
    const K = this.kit, M = this.M, c = Math.cos(h), s = Math.sin(h);
    const at = (a: number, b: number) => [x + a * c - b * s, z + a * s + b * c] as const;
    K.add(M.red, new THREE.BoxGeometry(2.2, 1.0, 2.2), x, 0.5, z, h);                      // red lower half
    K.add(M.blue, new THREE.BoxGeometry(2.2, 1.55, 2.2), x, 1.775, z, h);                  // blue upper half
    K.add(M.white, new THREE.BoxGeometry(2.2 * 1.04, 0.06, 2.2 * 1.04), x, 1.02, z, h);   // white band
    for (const [a, b, w, d] of [[1.105, 0, 0.02, 1.5], [0, 1.105, 1.5, 0.02], [0, -1.105, 1.5, 0.02]] as const) {
      const [px, pz] = at(a, b); K.add(M.glass, new THREE.BoxGeometry(w, 0.75, d), px, 1.75, pz, h);   // windows
    }
    { const [px, pz] = at(-1.105, 0); K.add(M.glass, new THREE.BoxGeometry(0.02, 1.9, 0.8), px, 0.95, pz, h); }   // door (back)
    K.add(M.white, new THREE.BoxGeometry(2.7, 0.14, 2.7), x, 2.62, z, h);                   // roof slab
    for (const sd of [-1, 1]) { const [px, pz] = at(0, sd * 0.6); K.add(M.sign, new THREE.BoxGeometry(0.06, 0.42, 1.35), px, 2.95, pz, h + Math.PI / 2); }
    { const [px, pz] = at(0.25, 0); K.add(M.lampR, new THREE.BoxGeometry(0.18, 0.14, 0.18), px, 2.78, pz, h); }
    { const [px, pz] = at(-0.25, 0); K.add(M.lampB, new THREE.BoxGeometry(0.18, 0.14, 0.18), px, 2.78, pz, h); }
    this.g.world.addSolid(rect(x, z, h, 1.15, 1.15));
  }

  /** Place the pickets: busy junctions on main roads near the play area, and the Parliament gates. */
  build(cx: number, cz: number, gates: { x: number; z: number; w: number; nx: number; nz: number; ux: number; uz: number }[]) {
    const W = this.g.world;
    // around Parliament (the heart of the map), else around the player
    if (gates.length) { cx = gates.reduce((a, g) => a + g.x, 0) / gates.length; cz = gates.reduce((a, g) => a + g.z, 0) / gates.length; }
    const cands: { e: GEdge; fwd: boolean; d: number }[] = [];
    for (const n of W.nodes) {
      if (n.out.length < 3) continue;
      const d = Math.hypot(n.x - cx, n.z - cz);
      if (d > 5000) continue;
      for (const o of n.out) if (o.edge.w >= 7 && o.edge.len > 50 && !o.edge.bridge) cands.push({ e: o.edge, fwd: !o.forward, d: d - (o.edge.major ? 300 : 0) });
    }
    cands.sort((a, b) => a.d - b.d);
    this.why.cands = cands.length;
    for (const c of cands) {
      if (this.posts.filter((p) => p.kind === 'naka').length >= 6) break;
      const e = c.e, L = e.len, hw = e.w / 2;
      const stopP = edgePose(e, c.fwd, L - 34, 0);
      if (this.posts.some((p) => Math.hypot(p.x - stopP.x, p.z - stopP.z) < (p.kind === 'gate' ? 60 : 220))) continue;
      // keep clear of buildings: the booth stands on the kerb-side footpath
      const boothP = edgePose(e, c.fwd, L - 28, hw + 2.6);
      if (W.solidAt(boothP.x, boothP.z, 1.6)) { this.why.solid++; continue; }
      const fx = Math.cos(stopP.h), fz = Math.sin(stopP.h);
      const lx = Math.sin(stopP.h), lz = -Math.cos(stopP.h);   // kerb side (left of travel)
      const kb = edgePose(e, c.fwd, L - 24, hw - 0.4), cb = edgePose(e, c.fwd, L - 30, 0);
      this.barricade(kb.x, kb.z, kb.h + Math.PI / 2 * 0 + 0);   // boards across the road narrow the kerb lane
      this.barricade(cb.x, cb.z, cb.h);
      this.booth(boothP.x, boothP.z, boothP.h);
      const road = Math.atan2(-lz, -lx);   // facing the road from the kerb
      const s1 = edgePose(e, c.fwd, L - 22, hw + 0.9), s2 = edgePose(e, c.fwd, L - 31, hw + 1.1);
      const carP = edgePose(e, c.fwd, L - 46, hw + 1.25);
      this.posts.push({
        kind: 'naka', name: e.name || 'Police picket', x: stopP.x, z: stopP.z,
        spots: [{ x: s1.x, z: s1.z, h: road }, { x: s2.x, z: s2.z, h: road + 0.5 }],
        carSpot: { x: carP.x, z: carP.z, h: carP.h },
        stop: { x: kb.x - fx * 9 - lx * 0, z: kb.z - fz * 9, fx, fz, hw },
        check: null, cool: 3, seen: new WeakSet(), officers: [],
      });
    }
    // Parliament gates: a pair of barricades outside each vehicle gate, an officer on guard
    for (const gt of gates) {
      if (gt.w < 5) continue;
      const h = Math.atan2(gt.uz, gt.ux);
      for (const s of [-1, 1]) {
        const x = gt.x + gt.nx * 4.5 + gt.ux * s * (gt.w / 2 - 0.6), z = gt.z + gt.nz * 4.5 + gt.uz * s * (gt.w / 2 - 0.6);
        this.barricade(x, z, h + Math.PI / 2);
      }
      const ox = gt.x + gt.nx * 2.2 + gt.ux * (gt.w / 2 + 0.6), oz = gt.z + gt.nz * 2.2 + gt.uz * (gt.w / 2 + 0.6);
      this.posts.push({ kind: 'gate', name: 'Parliament gate', x: gt.x, z: gt.z, spots: [{ x: ox, z: oz, h: Math.atan2(gt.nz, gt.nx) }], check: null, cool: 0, seen: new WeakSet(), officers: [] });
    }
    this.g.scene.add(this.kit.build());
  }

  /* ---------------- people ---------------- */
  private spawnPed(x: number, z: number, dress: Dress | null, job: string, cop = false): Ped | null {
    const p = new Ped();
    if (!p.placeAt(this.g.world, x, z)) return null;
    p.x = x; p.z = z; p.away = true;
    if (cop) { p.cop = true; p.armed = true; p.brave = true; p.hp = 150; }
    if (dress) p.human.setDress(dress);
    p.job = job;
    this.g.peds.push(p); this.g.scene.add(p.human.group); p.sync();
    return p;
  }
  private show(p: Ped) { p.clearRag(); p.dead = false; p.down = 0; if (!this.g.peds.includes(p)) this.g.peds.push(p); this.g.scene.add(p.human.group); p.human.group.visible = true; }
  private hide(p: Ped) { p.dead = true; this.g.scene.remove(p.human.group); if (p.gun) p.gun.visible = false; }
  after(s: number, fn: () => void) { this.timers.push({ t: this.g.t + s, fn }); }
  /** busy with something more urgent (scared, fighting, hurt): the job waits */
  free(p: Ped) { return p.down === 0 && p.fleeT <= 0 && p.runT <= 0 && p.surrenderT <= 0 && p.angryT <= 0 && p.reactIn <= 0 && p.coverT <= 0; }

  /**
   * Which way in (or out) for someone: the door asked for if its seat is free and the door can open; a driver whose
   * own door is blocked goes by the front passenger's door and slides across; a passenger takes another free seat.
   * Falls back to the asked way (better a tight squeeze than nobody moving).
   */
  pickWay(v: Vehicle, door: string | null, driver: boolean, boarding: boolean, who?: Ped): { way: Way; shuffle: boolean } | null {
    Vehicle.doorUser = who ?? null;   // the one getting in / out doesn't block their own door
    try { return this.pickWayFor(v, door, driver, boarding); } finally { Vehicle.doorUser = null; }
  }
  private pickWayFor(v: Vehicle, door: string | null, driver: boolean, boarding: boolean): { way: Way; shuffle: boolean } | null {
    const C = this.g.cabin, ws = allWays(v);
    const asked = (door ? ws.find((w) => w.key === door) : undefined) ?? ws.find((w) => w.driver === driver) ?? ws[0];
    if (!asked) return null;
    const usable = (w: Way) => (!boarding || C.free(v, w)) && !C.busy(v, w.id) && wayClear(v, w);
    if (usable(asked)) return { way: asked, shuffle: false };
    if (asked.driver) {
      const pw = frontWays(v).find((w) => !w.driver);
      if (pw && C.free(v, pw) && wayClear(v, pw)) return { way: pw, shuffle: true };
    } else {
      const other = ws.find((w) => !w.driver && w !== asked && usable(w));
      if (other) return { way: other, shuffle: false };
    }
    return { way: asked, shuffle: false };
  }

  /** Walk to a car door, open it, climb in; then the car has its person (driver or passenger). */
  board(p: Ped, v: Vehicle, door: string | null, asDriver: boolean, then?: () => void) {
    const sel = cabin(v) ? this.pickWay(v, door, asDriver || door === v.driverDoor, true, p) : null;
    if (sel) {   // a car with a cabin: the full walk-up, door, sit-down (carseat.ts)
      p.task = { kind: 'board', x: 0, z: 0, v, door: sel.way.key ?? undefined, way: sel.way, drive: asDriver, shuffle: sel.shuffle, phase: 0, t: 0, then };
      return;
    }
    p.task = { kind: 'board', x: 0, z: 0, v, door: door ?? undefined, phase: 0, t: 0, then: () => {
      this.hide(p);
      if (asDriver) v.setDriver('ai');
      if (door) this.after(0.45, () => { if (!v.dead) v.setDoor(door, false); });
      then?.();
    } };
  }
  /**
   * Climb out through a door (or off a bike) and stand beside it; the door shuts behind. In a car with a cabin the
   * person sitting there opens the door, swings the legs out, stands up in the opening and steps clear (carseat.ts);
   * p must be the same person (model) as the one seen sitting there (see seatLook).
   */
  alight(v: Vehicle, door: string | null, p: Ped, wasDriver: boolean, then?: () => void, tries = 0) {
    if (cabin(v)) {
      const C = this.g.cabin;
      const fromDriver = wasDriver || (!!door && door === v.driverDoor);
      const sel = this.pickWay(v, door, fromDriver, false, p);
      if (sel) {
        // the driver's own door blocked and the other front seat taken: wait a moment for it (up to ~6 s)
        Vehicle.doorUser = p; const clearNow = wayClear(v, sel.way); Vehicle.doorUser = null;
        if (fromDriver && sel.way.driver && !clearNow && tries < 6) { this.after(1, () => this.alight(v, door, p, wasDriver, then, tries + 1)); return; }
        const seatId = fromDriver ? 'D' : sel.way.id;
        let h = seatId === 'D' ? v.releaseSeat() : C.takeRider(v, seatId);
        const look = p.human.real?.name;
        if (h && look && h.userData.look !== look) { v.group.remove(h); h = null; }   // not the same person: their own figure
        if (!h) {
          h = makeSitter(sel.way, false, look);
          if (h) lookLike(h, p.human.real?.root, p.human.dress);
        }
        if (h) {
          if (seatId === 'D') v.seatHeld = true;
          if (wasDriver) v.setDriver(null);
          p.dead = true; this.g.scene.remove(p.human.group); if (p.gun) p.gun.visible = false;   // in the car until out
          const way = sel.way, fig = h;
          C.start(v, way, 'out', fig, { shuffle: fromDriver && !way.driver, done: (ok, r) => {
            v.group.remove(fig);
            if (seatId === 'D') v.seatHeld = false;
            if (v.dead) return;
            const at = rideExit(r);
            p.x = at.x; p.z = at.z; p.h = outward(v, way); this.show(p); p.sync();
            // step clear of the door, which is then pushed shut
            const cl = wayWorld(v, way, 'clear');
            p.task = { kind: 'walk', x: cl.x, z: cl.z, speed: 1.1, then: () => {
              if (way.key) this.after(0.25, () => { if (!v.dead) v.setDoor(way.key!, false); });
              then?.();
            } };
          } });
          return;
        }
      }
    }
    if (door) v.setDoor(door, true);
    this.after(door ? 0.4 : 0.05, () => {
      if (v.dead) return;
      const ds = door ? v.doorSpotFor(door, 0.55) : null;
      const out = ds ?? v.driverDoorSpot(0.6);
      const ix = ds ? ds.ix : (out.x + v.x) / 2, iz = ds ? ds.iz : (out.z + v.z) / 2;
      if (wasDriver) v.setDriver(null);
      p.x = ix; p.z = iz; p.h = v.h; this.show(p); p.sync();
      p.task = { kind: 'walk', x: out.x, z: out.z, speed: 1.0, then: () => { if (door) this.after(0.3, () => { if (!v.dead) v.setDoor(door, false); }); then?.(); } };
    });
  }

  /** Run one person's job for this frame (instead of their own wandering). */
  step(p: Ped, dt: number) {
    const T = p.task!, W = this.g.world;
    const done = () => { const fn = T.then; p.task = null; fn?.(); };
    if (T.kind === 'stand') {
      // on guard: face the road, glance around now and then
      const look = (T.h ?? p.h) + Math.sin(this.g.t * 0.37 + p.x) * 0.45;
      p.h += angleDiff(p.h, look) * Math.min(1, dt * 2.5);
      p.curSpd = 0; p.speed;
      p.human.animate(dt, 0);
      if (T.t !== undefined) { T.t -= dt; if (T.t <= 0) done(); }
    } else {
      let tx = T.x, tz = T.z;
      const v = T.v as Vehicle | undefined;
      if (T.kind === 'board' && v) {
        if (v.dead || v.driver === 'player') { p.task = null; p.rejoin(W); return; }
        if (T.way) { this.stepBoard(p, T, v, dt); return; }
        const ds =T.door ? v.doorSpotFor(T.door, 0.55) : null, sp = ds ?? v.driverDoorSpot(0.6);
        if (T.phase === 0) { tx = sp.x; tz = sp.z; }
        else {
          T.t = (T.t ?? 0) + dt;
          p.h += angleDiff(p.h, faceTo(p.x, p.z, v.x, v.z)) * Math.min(1, dt * 8);
          p.human.animate(dt, 0);
          if (T.phase === 1 && T.t > (T.door ? 0.5 : 0.15)) { T.phase = 2; T.t = 0; }
          if (T.phase === 2) {
            const ix = ds ? ds.ix : v.x, iz = ds ? ds.iz : v.z, k = Math.min(1, T.t / 0.55);
            p.x += (ix - p.x) * k * 0.3; p.z += (iz - p.z) * k * 0.3;
            if (T.t > 0.55) { done(); return; }
          }
          p.sync();
          return;
        }
      } else if (v && T.kind === 'walk') { const s = v.driverDoorSpot(0.8); tx = s.x; tz = s.z; }   // to a car's window
      const dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz);
      const spd = Math.min(T.speed ?? Math.max(1.2, p.speed), d / Math.max(dt, 1e-3));
      if (d > 0.2) {
        p.x += (dx / d) * spd * dt; p.z += (dz / d) * spd * dt;
        p.h += angleDiff(p.h, Math.atan2(dz, dx)) * Math.min(1, dt * 7);
        const q = { x: p.x, z: p.z }; W.resolveCircle(q, 0.3, 0); p.x = q.x; p.z = q.z;
        p.curSpd = spd; p.human.animate(dt, spd);
      } else if (T.kind === 'board') { T.phase = 1; T.t = 0; if (T.door) v!.setDoor(T.door, true); }
      else { done(); return; }
    }
    p.sync();
  }

  /**
   * Getting into a car with a cabin, on foot: 0 walk to the door (round the end if on the far side), 1 the door
   * swings open (face it), 2 step into the opening and turn your back to the seat, 3 sit down and swing in (carseat).
   */
  private stepBoard(p: Ped, T: Task, v: Vehicle, dt: number) {
    const W = this.g.world, way = T.way as Way, C = this.g.cabin;
    if (Math.hypot(v.vx, v.vz) > 2 || (T.phase! < 3 && C.busy(v, way.id))) { p.task = null; p.rejoin(W); return; }
    T.t = (T.t ?? 0) + dt;
    const walkTo = (x: number, z: number, sp: number, faceEnd?: number) => {
      const dx = x - p.x, dz = z - p.z, d = Math.hypot(dx, dz), s = Math.min(sp, d / Math.max(dt, 1e-3));
      if (d > 0.03) { p.x += (dx / d) * s * dt; p.z += (dz / d) * s * dt; }
      const want = faceEnd !== undefined && d < 0.3 ? faceEnd : d > 0.03 ? Math.atan2(dz, dx) : p.h;
      p.h += angleDiff(p.h, want) * Math.min(1, dt * 7);
      p.curSpd = d > 0.03 ? s : 0; p.human.animate(dt, p.curSpd);
      return d;
    };
    if (T.phase === 0) {
      const a = approachPoint(v, way, p.x, p.z);
      const d = walkTo(a.x, a.z, Math.max(1.3, Math.min(p.speed, 1.6)));
      const q = { x: p.x, z: p.z }; W.resolveCircle(q, 0.3, 0); p.x = q.x; p.z = q.z;   // round posts and walls
      if (a.last && d < 0.12) { T.phase = 1; T.t = 0; if (way.key) v.setDoor(way.key, true); }
      if (T.t > 25) { p.task = null; p.rejoin(W); return; }   // can't get there
    } else if (T.phase === 1) {
      // the door swings open: look at the opening
      const inn = wayWorld(v, way, 'in');
      p.h += angleDiff(p.h, Math.atan2(inn.z - p.z, inn.x - p.x)) * Math.min(1, dt * 6);
      p.curSpd = 0; p.human.animate(dt, 0);
      if (!way.key || v.doorAngle(way.key) > 0.72 || T.t > 1.3) { T.phase = 2; T.t = 0; }
    } else if (T.phase === 2) {
      // into the opening, then turn round (back to the seat)
      const inn = wayWorld(v, way, 'in'), out = outward(v, way);
      const d = walkTo(inn.x, inn.z, 0.9, out);
      if ((d < 0.05 && Math.abs(angleDiff(p.h, out)) < 0.2) || T.t > 2.2) {
        const h = makeSitter(way, false, p.human.real?.name);
        if (!h) { const fn = T.then; p.task = null; this.hide(p); if (T.drive && way.driver) v.setDriver('ai'); fn?.(); return; }
        lookLike(h, p.human.real?.root, p.human.dress);
        T.phase = 3;
        this.hide(p);
        const toDriver = way.driver || !!T.shuffle;
        if (toDriver) v.seatHeld = true;
        C.start(v, way, 'in', h, { shuffle: !!T.shuffle, done: (ok, r) => {
          if (!ok) {   // the car went (wrecked / driven off): back on foot beside it
            v.group.remove(h); if (toDriver) v.seatHeld = false;
            const at = rideExit(r); p.x = at.x; p.z = at.z; p.task = null; this.show(p); p.rejoin(W); return;
          }
          if (toDriver) { v.takeSeat(h, false, h.userData.look); if (T.drive) v.setDriver('ai'); }
          else C.seatRider(v, way.id, h);
          const fn = T.then; p.task = null; fn?.();
        } });
        return;
      }
    }
    p.sync();
  }

  /* ---------------- every frame ---------------- */
  update(dt: number) {
    const G = this.g, t = G.t, pl = G.player;
    for (let i = this.timers.length - 1; i >= 0; i--) if (t >= this.timers[i].t) { const f = this.timers[i].fn; this.timers.splice(i, 1); f(); }
    const calm = G.police.stars === 0;
    for (const post of this.posts) {
      const d = Math.hypot(post.x - pl.x, post.z - pl.z);
      post.officers = post.officers.filter((p) => !p.dead || p.task?.kind === 'board');
      // officers come on duty when you are near (and go off when you are far: nobody to see them)
      if (d < 230 && !post.officers.length && !post.check) {
        post.spots.forEach((s, i) => {
          const p = this.spawnPed(s.x, s.z, 'police', post.kind === 'gate' ? 'Delhi Police · gate duty' : 'Delhi Police · picket duty', true);
          if (!p) return;
          p.h = s.h; p.post = s; p.task = { kind: 'stand', x: s.x, z: s.z, h: s.h };
          post.officers.push(p);
          if (i === 0 && post.kind === 'naka' && !post.car && post.carSpot) {
            const v = new Vehicle('police'); const cs = post.carSpot;
            v.x = cs.x; v.z = cs.z; v.h = cs.h; v.keep = true; v.crewDress = 'police';
            G.traffic.vehicles.push(v); G.scene.add(v.group); v.sync(t);
            post.car = v;
          }
        });
      }
      // back to the post when the trouble is over
      if (calm) for (const p of post.officers) if (!p.dead && !p.task && this.free(p) && p.post) {
        const s = p.post; p.task = { kind: 'walk', x: s.x, z: s.z, then: () => { p.task = { kind: 'stand', x: s.x, z: s.z, h: s.h }; } };
      }
      if (post.kind === 'naka' && calm) this.updateCheck(post, dt);
    }
    if (calm) this.updateErrands(dt);
    else for (const e of this.errands) if (e.v.ai) e.v.ai.hold = e.stage >= 1 && e.crew.some((c) => !c.p.dead) ? e.v.ai.hold : false;
  }

  /** Naka: now and then one car is waved down, an officer walks to the driver's window, then waves it on. */
  private updateCheck(post: Post, dt: number) {
    const S = post.stop!;
    post.cool -= dt;
    const ck = post.check;
    if (ck) {
      const { v, cop } = ck;
      ck.t += dt;
      if (v.dead || !v.ai || v.driver !== 'ai' || cop.dead || !this.free(cop) || ck.t > 40) {
        if (v.ai) v.ai.stop = false;
        post.check = null; post.cool = 8; return;
      }
      if (ck.phase === 0 && Math.abs(v.speed) < 0.2 && !cop.task?.v) {
        ck.phase = 1;
        cop.task = { kind: 'walk', x: 0, z: 0, v, speed: 1.5, then: () => {
          cop.task = { kind: 'stand', x: cop.x, z: cop.z, h: faceTo(cop.x, cop.z, v.x, v.z), t: 4 + Math.random() * 4, then: () => {
            // papers fine: wave it on, back to the post
            if (v.ai) v.ai.stop = false;
            v.hornUntil = 0;
            const s = cop.post!; cop.task = { kind: 'walk', x: s.x, z: s.z, then: () => { cop.task = { kind: 'stand', x: s.x, z: s.z, h: s.h }; } };
            post.check = null; post.cool = 10 + Math.random() * 15;
          } };
        } };
      }
      return;
    }
    if (post.cool > 0) return;
    const cop = post.officers.find((p) => !p.dead && p.task?.kind === 'stand' && this.free(p));
    if (!cop) return;
    for (const v of this.g.traffic.vehicles) {
      if (v.dead || !v.ai || v.driver !== 'ai' || v.type === 'police' || v.ai.hold || v.ai.stop || post.seen.has(v)) continue;
      const rx = v.x - S.x, rz = v.z - S.z, along = rx * S.fx + rz * S.fz, lat = Math.abs(-rx * S.fz + rz * S.fx);
      if (along < -30 || along > -16 || lat > S.hw || Math.cos(v.h - Math.atan2(S.fz, S.fx)) < 0.8) continue;
      post.seen.add(v);
      if (Math.random() > 0.45) continue;
      v.ai.stop = true;
      post.check = { v, cop, phase: 0, t: 0 };
      // the officer steps towards the lane, hand raised
      cop.task = { kind: 'walk', x: (cop.x + S.x) / 2, z: (cop.z + S.z) / 2, speed: 1.3, then: () => { cop.task = { kind: 'stand', x: cop.x, z: cop.z, h: faceTo(cop.x, cop.z, v.x, v.z) }; } };
      return;
    }
  }

  /** Errands: a few vehicles near you pull over and their people get out to do something, then drive on. */
  private updateErrands(dt: number) {
    const G = this.g, pl = G.player;
    for (const e of this.errands) this.runErrand(e, dt);
    this.errands = this.errands.filter((e) => e.stage >= 0);
    this.nextErrand -= dt;
    if (this.nextErrand > 0 || this.errands.length >= 3) return;
    this.nextErrand = 3 + Math.random() * 4;
    const cands = G.traffic.vehicles.filter((v) => {
      if (v.dead || !v.ai || v.driver !== 'ai' || v.ai.hold || v.ai.stop || !v.realModel || v.keep) return false;
      const d = Math.hypot(v.x - pl.x, v.z - pl.z), e = v.ai.ref.edge;
      return d > 30 && d < 140 && !e.bridge && e.w >= 7 && e.len - v.ai.s > 30 && v.ai.s > 10 && !this.errands.some((x) => x.v === v);
    });
    if (!cands.length) return;
    const v = pick(cands);
    const kind: ErrKind | null = v.type === 'police' ? 'patrol'
      : v.livery === 'zomato' || v.livery === 'swiggy' ? 'deliver'
      : v.livery === 'ola' || v.livery === 'uber' || v.livery === 'rapido' ? 'taxi'
      : Math.random() < 0.5 ? 'errand' : null;
    if (!kind) return;
    v.ai!.hold = true;
    this.errands.push({ v, kind, stage: 0, t: 0, crew: [], out: 0, giveUp: 25 });
  }

  private runErrand(e: Errand, dt: number) {
    const G = this.g, v = e.v;
    e.t += dt;
    const end = () => { if (v.ai) v.ai.hold = false; e.stage = -1; };
    if (v.dead || v.driver === 'player' || v.wrecked || !v.ai) {   // car gone / taken: the people just go about their day
      for (const c of e.crew) if (!c.p.dead) { c.p.task = null; c.p.rejoin(G.world); }
      e.stage = -1; return;
    }
    const kerb = (p: Ped, ahead: number, outM: number) => {
      // a spot on the footpath beside the car (kerb side = left of travel)
      const fx = Math.cos(v.h), fz = Math.sin(v.h), lx = Math.sin(v.h), lz = -Math.cos(v.h);
      return { x: v.x + fx * ahead + lx * outM, z: v.z + fz * ahead + lz * outM, face: Math.atan2(-lz, -lx), p };
    };
    if (e.stage === 0) {   // pulling over
      if (Math.abs(v.speed) < 0.15 && (v.ai.pull ?? 0) > 0.97) { e.stage = 1; e.t = 0; this.startErrand(e, kerb); }
      else if (e.t > 15) end();
      return;
    }
    if (e.stage === 1) {   // people out and about; when everyone is back in, drive on
      if (e.crew.length && e.crew.every((c) => c.p.dead && c.p.task === null) && e.t > 1) {
        if (!v.driver) v.setDriver('ai');
        this.after(0.8, () => { if (v.ai) v.ai.hold = false; });
        e.stage = -1;
      } else if (e.t > 75) {   // something went wrong (people scared off): the car stays parked
        e.stage = -1;
      }
    }
  }

  private startErrand(e: Errand, kerb: (p: Ped, ahead: number, outM: number) => { x: number; z: number; face: number }) {
    const v = e.v, hw = v.halfW;
    const driverDoor = v.driverDoor, isBike = v.type === 'bike';
    const back = (c: { p: Ped; door: string | null; driver: boolean }) => this.board(c.p, v, c.door, c.driver);
    const getOut = (dress: Dress | null, job: string, door: string | null, driver: boolean, cop: boolean, after: (c: { p: Ped; door: string | null; driver: boolean }) => void) => {
      const p = new Ped();
      if (!p.placeAt(this.g.world, v.x, v.z)) return;
      p.dead = true;   // not in the world until out of the door
      if (cop) { p.cop = true; p.armed = true; p.brave = true; p.hp = 150; }
      if (dress) p.human.setDress(dress);
      p.job = job;
      const c = { p, door, driver };
      e.crew.push(c);
      this.alight(v, door, p, driver, () => after(c));
    };
    if (e.kind === 'patrol') {
      // both officers out; stand on the kerb watching the road; back in and off again
      const stay = 15 + Math.random() * 20;
      for (const [door, drv] of [[driverDoor, true], [v.passengerDoor, false]] as const) {
        getOut('police', 'Delhi Police · patrol', door, drv, true, (c) => {
          const s = kerb(c.p, drv ? 1.5 : -1.5, hw + 1.6);
          c.p.task = { kind: 'walk', x: s.x, z: s.z, then: () => { c.p.task = { kind: 'stand', x: s.x, z: s.z, h: s.face, t: stay, then: () => back(c) }; } };
        });
      }
    } else if (e.kind === 'errand') {
      // the driver gets out, walks a few steps up the footpath, waits (phone call / shop), comes back
      getOut(null, '', driverDoor, true, false, (c) => {
        const s = kerb(c.p, 4 + Math.random() * 6, hw + 3.2);
        c.p.task = { kind: 'walk', x: s.x, z: s.z, then: () => { c.p.task = { kind: 'stand', x: s.x, z: s.z, h: s.face + Math.PI, t: 8 + Math.random() * 10, then: () => back(c) }; } };
      });
    } else if (e.kind === 'deliver') {
      const brand = v.livery as Dress;
      getOut(brand, brand === 'zomato' ? 'Zomato delivery partner' : 'Swiggy delivery partner', null, true, false, (c) => {
        const s = kerb(c.p, 2, hw + 5.5);   // to the building's door, hands the order over, back
        c.p.task = { kind: 'walk', x: s.x, z: s.z, speed: 2.2, then: () => { c.p.task = { kind: 'stand', x: s.x, z: s.z, h: s.face + Math.PI, t: 5 + Math.random() * 4, then: () => back(c) }; } };
      });
    } else {
      // app cab / bike taxi: sometimes a rider gets out at the back, then someone waiting gets in
      const rear = isBike ? null : v.kerbRearDoor;
      if (!isBike && Math.random() < 0.5) {
        getOut(null, '', rear, false, false, (c) => {
          c.p.task = null; c.p.rejoin(this.g.world); c.p.dead = false;
          e.crew = e.crew.filter((x) => x !== c);
        });
      }
      // the passenger: someone already on the footpath nearby, or a person who was waiting
      let rider = this.g.peds.find((p) => !p.cop && !p.task && !p.job && this.free(p) && Math.hypot(p.x - v.x, p.z - v.z) < 22);
      if (!rider) { const s = kerb(null as unknown as Ped, 6, hw + 2.6); rider = this.spawnPed(s.x, s.z, null, '') ?? undefined; }
      if (!rider) return;
      rider.job = isBike ? 'Rapido passenger' : v.livery === 'uber' ? 'Uber passenger' : 'Ola passenger';
      const c = { p: rider, door: rear, driver: false };
      e.crew.push(c);
      this.after(rear ? 1.2 : 0.2, () => this.board(rider!, v, rear, false));
    }
  }
}
