/**
 * The Parliament at work: both Houses sitting (see house.ts) and security at the doors.
 * At the public entrances: door-frame metal detectors, a baggage scanner with its operator, queue barriers and a
 * bilingual sign, with Parliament Security on duty; guards at attention at the ceremonial doors and walking the
 * front of every porch. Guards only (re)appear where nobody is looking and go back to their posts after trouble.
 * Inside a House: the murmur of the members and the member speaking on the PA.
 */
import * as THREE from 'three';
import { seatedClock } from './attire';
import { Ped } from './people';
import { House } from './house';
import type { Estate } from './parliament';
import type { World, Solid } from './world';
import type { Sound } from './audio';
import { pointInPoly, P2, mulberry32 } from './util';
import { Vehicle } from './vehicles';
import { forceModel } from './models';

interface Host {
  scene: THREE.Scene; world: World; peds: Ped[]; t: number; camera: THREE.PerspectiveCamera; sound: Sound;
  hiddenAt(x: number, z: number, far?: number): boolean;
  traffic: { vehicles: Vehicle[]; remove(v: Vehicle): void };
}
/** the cars of MPs, ministers and officials: white sedans and SUVs mostly, the odd PCR car (weights add up to ~1) */
const PARKED: [string | null, number][] = [['ciaz', 0.2], ['superb', 0.16], ['fortuner', 0.16], ['endeavour', 0.1], ['wagonr', 0.08], ['polo', 0.06], ['sclass', 0.05], ['bmw7', 0.03], ['rangerover', 0.04], [null, 0.12]];

export class Assembly {
  houses: House[] = [];
  private guards: { p: Ped | null; x: number; z: number; h: number; y: number; patrol?: [number, number][]; leg: number }[] = [];
  private kit = new THREE.Group();
  /** parked cars in the estate's bays: which bays are used (fixed per game), the car standing there now */
  private bays: { x: number; z: number; h: number; used: boolean; file: string | null; v: Vehicle | null }[] = [];
  private bayT = 0;
  private audio: { murmur: GainNode; voice: GainNode; syl: GainNode } | null = null;
  buildMs = 0;
  constructor(private g: Host, private estate: Estate) {}

  build() {
    const t0 = performance.now();
    for (const c of this.estate.chambers) { const h = new House(c, this.estate.interior); h.build(); this.houses.push(h); }
    this.buildSecurity();
    const r = mulberry32(77);
    this.bays = this.estate.parkSpots.map((b) => {
      let k = r(), file: string | null = null;
      for (const [f, w] of PARKED) { if ((k -= w) <= 0) { file = f; break; } }
      return { ...b, used: r() < 0.72, file, v: null };
    });
    this.g.scene.add(this.kit);
    this.buildMs = performance.now() - t0;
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
    p.human.setDress('security');   // the real dark-suited Parliament Security Service officer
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
  private dir = new THREE.Vector3();
  /** park cars in the bays near the camera (only where nobody is looking) and take them away when far off */
  private updateParking(dt: number, cam: THREE.Vector3) {
    if ((this.bayT -= dt) > 0) return;
    this.bayT = 0.5;
    const T = this.g.traffic;
    let made = 0;
    for (const b of this.bays) {
      if (!b.used) continue;
      const d = Math.hypot(b.x - cam.x, b.z - cam.z);
      if (b.v) {
        const v = b.v;
        // driven away (or wrecked, or towed by the traffic code): the bay is the car's no more
        if (v.dead || v.driver || Math.hypot(v.x - b.x, v.z - b.z) > 2.5 || !T.vehicles.includes(v)) { v.keep = false; b.v = null; b.used = false; continue; }
        if (d > 330 && this.g.hiddenAt(b.x, b.z)) { T.remove(v); b.v = null; }
        continue;
      }
      if (d > 260 || made >= 2 || !this.g.hiddenAt(b.x, b.z)) continue;
      if (b.file) forceModel(b.file);
      const v = new Vehicle(b.file ? 'car' : 'police');
      v.x = b.x; v.z = b.z; v.h = b.h; v.speed = 0; v.keep = true;
      T.vehicles.push(v); this.g.scene.add(v.group); v.sync(0);
      b.v = v; made++;
    }
  }
  update(dt: number) {
    seatedClock.value = this.g.t;   // the seated members' breathing and shifting (attire.ts)
    const cam = this.g.camera.position;
    this.updateParking(dt, cam);
    for (const gd of this.guards) {
      if (!gd.p || gd.p.dead) { gd.p = null; if (Math.random() < dt * 2) this.staffGuard(gd); continue; }
      const p = gd.p;
      if (p.task || p.down > 0 || p.copState || p.fleeT > 0 || p.runT > 0 || p.angryT > 0) continue;
      // trouble over: back to the post
      const home = gd.patrol ? gd.patrol[0] : [gd.x, gd.z];
      p.task = { kind: 'walk', x: home[0], z: home[1], speed: 1.4, then: () => { p.y = gd.y; this.duty(gd); } };
    }
    this.g.camera.getWorldDirection(this.dir);
    let inside: House | null = null;
    for (const h of this.houses) {
      const isIn = pointInPoly(cam.x, cam.z, h.c.room);
      if (isIn) inside = h;
      // drawn only from inside the House or its doors / galleries; elsewhere it fills and empties all at once
      const atDoor = h.c.doors.length ? h.c.doors.some((d) => Math.hypot(d[0] - cam.x, d[1] - cam.z) < 12) : Math.hypot(h.cx - cam.x, h.cz - cam.z) < 42;
      if (!isIn && !atDoor) {
        h.hide();
        h.fillT2 -= dt;
        if (h.fillT2 <= 0) { h.fillT2 = 5; h.fill(h.phase(this.g.t).occ, true); }
        continue;
      }
      h.update(dt, this.g.t, cam, this.dir, !isIn && this.g.hiddenAt(h.cx, h.cz, 400));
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
    const talking = !!h && !!h.orator && h.phase(this.g.t).sitting;
    A.voice.gain.setTargetAtTime(talking ? 0.35 : 0, now, 0.3);
    if (talking && Math.random() < dt * 7) {   // next syllable: pitch, vowel and loudness all wander
      A.syl.gain.setTargetAtTime(Math.random() < 0.18 ? 0 : 0.3 + Math.random() * 0.5, now, 0.03);
      A.osc.frequency.setTargetAtTime(110 + Math.random() * 45, now, 0.05);
      A.f1.frequency.setTargetAtTime(400 + Math.random() * 500, now, 0.04);
      A.f2.frequency.setTargetAtTime(1100 + Math.random() * 1100, now, 0.04);
    }
  }
}
