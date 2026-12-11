/**
 * Parliament estate dressing (our own models): rows of national flags that wave in the wind (one instanced mesh,
 * the wave runs in the vertex shader), vehicle security checkpoints at the gates (hydraulic road blocker, drop-arm
 * boom, steel bollards, under-vehicle mirror, CCTV mast, speed breaker, cones, bilingual signs), clipped
 * shrubs and flower beds (instanced), and board signs.
 */
import * as THREE from 'three';
import { Builder } from './util';
import type { Solid } from './world';

type P2 = [number, number];
export interface PropBuilders { plain: Builder; dark: Builder; glass: Builder; solids: Solid[] }

/* ------------------------------------------------------------------ flags */
function tricolour(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = 384; c.height = 256;
  const t = c.getContext('2d')!;
  t.fillStyle = '#ff9933'; t.fillRect(0, 0, 384, 86); t.fillStyle = '#ffffff'; t.fillRect(0, 86, 384, 85); t.fillStyle = '#138808'; t.fillRect(0, 171, 384, 85);
  t.strokeStyle = '#000080'; t.fillStyle = '#000080'; t.lineWidth = 3;
  t.beginPath(); t.arc(192, 128, 36, 0, Math.PI * 2); t.stroke();
  t.beginPath(); t.arc(192, 128, 6, 0, Math.PI * 2); t.fill();
  for (let k = 0; k < 24; k++) { const a = (k / 24) * Math.PI * 2; t.beginPath(); t.moveTo(192, 128); t.lineTo(192 + Math.cos(a) * 36, 128 + Math.sin(a) * 36); t.lineWidth = 1.6; t.stroke(); }
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  return tex;
}
/** Many flags on poles; each waves with its own phase. Call update(t) every frame (one uniform). */
export class FlagSet {
  mesh: THREE.InstancedMesh | null = null;
  private time = { value: 0 };
  private spots: { x: number; y: number; z: number; ang: number; s: number }[] = [];
  /** a pole of height h at x,z (base at y0), flag size s (width, m), flying towards angle `ang` (wind direction) */
  add(b: Builder, x: number, z: number, y0: number, h: number, s: number, ang: number) {
    b.cyl(0.06 + h * 0.003, 0.1 + h * 0.005, h, 0xe9e9e6, x, y0 + h / 2, z, 10).cyl(0.18, 0.18, 0.12, 0xc9a54a, x, y0 + h + 0.05, z, 10);
    b.cyl(0.35, 0.45, 0.5, 0xd8d2c6, x, y0 + 0.25, z, 12);
    this.spots.push({ x, y: y0 + h - s * 0.36, z, ang, s });
  }
  build(into: THREE.Object3D) {
    if (!this.spots.length) return;
    const g = new THREE.PlaneGeometry(1.5, 1, 16, 8);
    g.translate(0.75, 0, 0);    // hoist edge at x 0 (on the pole)
    const mat = new THREE.MeshStandardMaterial({ map: tricolour(), side: THREE.DoubleSide, roughness: 0.85 });
    const time = this.time;
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = time;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;')
        .replace('#include <begin_vertex>', `#include <begin_vertex>
          float ph = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.61;
          float u = position.x / 1.5;
          float w = sin(position.x * 3.1 - uTime * 5.2 + ph) * 0.09 + sin(position.x * 5.3 + position.y * 2.0 - uTime * 7.9 + ph) * 0.035;
          transformed.z += w * u * 1.4;
          transformed.y -= u * u * 0.06;
          transformed.x -= abs(w) * u * 0.25;`)
        .replace('#include <beginnormal_vertex>', `#include <beginnormal_vertex>
          float phn = instanceMatrix[3].x * 0.37 + instanceMatrix[3].z * 0.61;
          float dz = cos(position.x * 3.1 - uTime * 5.2 + phn) * 0.28 * (position.x / 1.5) * 1.4;
          objectNormal = normalize(vec3(-dz, 0.0, 1.0));`);
    };
    const m = new THREE.InstancedMesh(g, mat, this.spots.length);
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), S = new THREE.Vector3(), P = new THREE.Vector3(), Y = new THREE.Vector3(0, 1, 0);
    this.spots.forEach((f, i) => {
      Q.setFromAxisAngle(Y, f.ang); S.set(f.s, f.s, f.s);
      M.compose(P.set(f.x, f.y, f.z), Q, S); m.setMatrixAt(i, M);
    });
    m.castShadow = true; m.frustumCulled = false;
    into.add(m);
    this.mesh = m;
  }
  update(t: number) { this.time.value = t; }
}

/* ------------------------------------------------------------------ signs */
const signCache = new Map<string, THREE.MeshStandardMaterial>();
/** A flat sign board material: background colour, lines of text (Hindi first, then English), border. */
export function signMat(lines: string[], bg = '#1d5e33', fg = '#ffffff', w = 512, h = 256): THREE.MeshStandardMaterial {
  const key = lines.join('|') + bg + fg + w + h;
  const hit = signCache.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const t = c.getContext('2d')!;
  t.fillStyle = bg; t.fillRect(0, 0, w, h);
  t.strokeStyle = fg; t.lineWidth = Math.max(4, h * 0.025); t.strokeRect(h * 0.04, h * 0.04, w - h * 0.08, h - h * 0.08);
  t.fillStyle = fg; t.textAlign = 'center'; t.textBaseline = 'middle';
  const n = lines.length, lh = (h * 0.8) / n;
  lines.forEach((s, i) => {
    let size = Math.floor(lh * (i === 0 ? 0.62 : 0.52));
    t.font = `bold ${size}px "Noto Sans Devanagari", "Nirmala UI", sans-serif`;
    while (t.measureText(s).width > w * 0.88 && size > 8) { size -= 2; t.font = `bold ${size}px "Noto Sans Devanagari", "Nirmala UI", sans-serif`; }
    t.fillText(s, w / 2, h * 0.1 + lh * (i + 0.5));
  });
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  const m = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.6, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.08 });
  signCache.set(key, m);
  return m;
}
/** A sign board on two legs (or on a wall when legs = 0), facing direction ang (local +z out). */
export function signBoard(into: THREE.Object3D, b: Builder, mat: THREE.Material, x: number, z: number, ang: number, w: number, h: number, y0: number, legs = true) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  m.position.set(x, y0 + h / 2, z); m.rotation.y = ang;
  into.add(m);
  const back = new THREE.Vector3(0, 0, -0.03).applyAxisAngle(new THREE.Vector3(0, 1, 0), ang);
  b.box(w + 0.08, h + 0.08, 0.05, 0x3a3d40, x + back.x, y0 + h / 2, z + back.z, ang);
  if (legs) for (const s of [-1, 1]) {
    const o = new THREE.Vector3(s * (w / 2 - 0.15), 0, -0.06).applyAxisAngle(new THREE.Vector3(0, 1, 0), ang);
    b.cyl(0.04, 0.04, y0 + h, 0x56595c, x + o.x, (y0 + h) / 2, z + o.z, 6);
  }
}

/* ------------------------------------------------------------------ vehicle checkpoint */
export interface Gate { x: number; z: number; w: number; nx: number; nz: number; ux: number; uz: number }
/**
 * Security at a vehicle gate (n points into the estate): outside a speed breaker and cones; at the gate line a
 * hydraulic road blocker (raised wedge, yellow and black) with its control post; inside a second drop-arm boom,
 * steel bollards lining the lane, the under-vehicle inspection mirror, a CCTV mast and STOP / pass signs.
 */
export function checkpoint(B: PropBuilders, into: THREE.Object3D, g: Gate) {
  const { plain, dark } = B;
  const ang = Math.atan2(-g.uz, g.ux);                 // box x along the fence
  const at = (s: number, o: number): P2 => [g.x + g.ux * s + g.nx * o, g.z + g.uz * s + g.nz * o];
  const W = Math.max(4, g.w - 1);
  // speed breaker outside (yellow / black chevrons) and one inside
  for (const o of [-9, 7]) {
    const n = Math.round(W / 0.6);
    for (let k = 0; k < n; k++) {
      const p = at(-W / 2 + (k + 0.5) * (W / n), o);
      plain.box(W / n, 0.07, 0.6, k % 2 ? 0x18181a : 0xf2c21b, p[0], 0.115, p[1], ang);
    }
  }
  // hydraulic road blocker: a low steel wedge across the lane, striped, in a pit frame (lowered: cars cross it)
  {
    const n = Math.round(W / 0.5);
    for (let k = 0; k < n; k++) {
      const p = at(-W / 2 + (k + 0.5) * (W / n), 1.4);
      dark.box(W / n, 0.06, 1.3, k % 2 ? 0x1a1a1c : 0xe8b51a, p[0], 0.11, p[1], ang);
    }
    const f = at(0, 1.4); dark.box(W + 0.3, 0.03, 1.6, 0x4a4d50, f[0], 0.085, f[1], ang);
    // control post with red / green lamps
    const c = at(W / 2 + 1.1, 1.4);
    dark.box(0.45, 1.25, 0.35, 0x2c3e50, c[0], 0.62, c[1], ang).box(0.12, 0.12, 0.05, 0xd32f2f, c[0], 1.1, c[1], ang).box(0.12, 0.12, 0.05, 0x2e7d32, c[0], 0.92, c[1], ang);
    B.solids.push({ kind: 'circle', x: c[0], z: c[1], r: 0.3, top: 1.3 });
  }
  // inner drop-arm boom (raised), with its counterweight housing
  {
    const s = -W / 2 - 0.9, p = at(s, 4.5);
    dark.box(0.5, 1.1, 0.5, 0xeeeeee, p[0], 0.55, p[1], ang).box(0.55, 0.12, 0.55, 0xd32f2f, p[0], 1.16, p[1], ang);
    for (let k = 0; k < 8; k++) {
      const q = at(s + 0.15, 4.5);
      plain.box(0.12, 0.6, 0.1, k % 2 ? 0xd32f2f : 0xffffff, q[0], 1.5 + k * 0.6, q[1], ang);
    }
    B.solids.push({ kind: 'circle', x: p[0], z: p[1], r: 0.35, top: 1.2 });
  }
  // steel bollards lining both sides of the lane inside the gate
  for (const sd of [-1, 1]) for (let k = 0; k < 6; k++) {
    const p = at(sd * (W / 2 + 0.5), 3 + k * 1.6);
    dark.cyl(0.11, 0.12, 0.95, 0xa7abaf, p[0], 0.48, p[1], 10).cyl(0.125, 0.125, 0.06, 0xf2c21b, p[0], 0.82, p[1], 10);
    B.solids.push({ kind: 'circle', x: p[0], z: p[1], r: 0.15, top: 0.95 });
  }
  // under-vehicle inspection mirror on its trolley, leaning on the guard post
  {
    const p = at(-W / 2 - 2.2, 2.6);
    dark.box(0.7, 0.04, 0.45, 0x2a2a2a, p[0], 0.12, p[1], ang + 0.4).cyl(0.06, 0.06, 0.06, 0x111111, p[0], 0.05, p[1], 8, Math.PI / 2);
    dark.cyl(0.015, 0.015, 1.5, 0x9a9a9a, p[0], 0.85, p[1], 6, 0.5, 0);
    plain.box(0.5, 0.02, 0.32, 0xcfe3f2, p[0] + g.nx * 0.05, 0.16, p[1] + g.nz * 0.05, ang + 0.4);
  }
  // CCTV mast with two cameras looking along the lane
  {
    const p = at(W / 2 + 2.4, 5.5);
    dark.cyl(0.08, 0.12, 6, 0x6d7276, p[0], 3, p[1], 8).box(0.9, 0.08, 0.08, 0x6d7276, p[0], 5.9, p[1], ang);
    for (const sd of [-1, 1]) { const q = at(W / 2 + 2.4 + sd * 0.4, 5.5); dark.box(0.4, 0.18, 0.2, 0xf0f0ec, q[0], 5.7, q[1], ang + sd * 0.5); }
    B.solids.push({ kind: 'circle', x: p[0], z: p[1], r: 0.2, top: 6 });
  }
  // cones outside, signs facing arriving traffic
  for (let k = 0; k < 4; k++) {
    const p = at((k - 1.5) * 1.1, -6);
    if (Math.abs((k - 1.5) * 1.1) > W / 2 - 1.2) { plain.cyl(0.03, 0.17, 0.7, 0xf06a10, p[0], 0.35, p[1], 10).cyl(0.11, 0.13, 0.1, 0xffffff, p[0], 0.42, p[1], 10); }
  }
  const face = Math.atan2(-g.nx, -g.nz);   // signs face out (towards cars coming in)
  const s1 = at(-W / 2 - 1.6, -3.5);
  signBoard(into, plain, signMat(['रुकिए — सुरक्षा जांच', 'STOP — SECURITY CHECK'], '#b71c1c'), s1[0], s1[1], face, 1.6, 0.9, 1.1);
  const s2 = at(W / 2 + 1.6, -3.5);
  signBoard(into, plain, signMat(['केवल वैध पास धारकों के लिए', 'ENTRY WITH VALID PASS ONLY'], '#0d3b66'), s2[0], s2[1], face, 1.6, 0.9, 1.1);
  B.solids.push({ kind: 'circle', x: s1[0], z: s1[1], r: 0.25, top: 2 }, { kind: 'circle', x: s2[0], z: s2[1], r: 0.25, top: 2 });
}

/* ------------------------------------------------------------------ gardens */
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _p = new THREE.Vector3(), _c = new THREE.Color();
/** Instanced flowers and clipped shrubs: collect spots, then build once. */
export class Garden {
  private flowers: { x: number; y: number; z: number; s: number; c: number }[] = [];
  private shrubs: { x: number; z: number; r: number; h: number; cone: boolean }[] = [];
  /** a bed of flowers filling an oriented rectangle (centre, u axis, half sizes) in rows of colours */
  bed(cx: number, cz: number, ux: number, uz: number, hu: number, hv: number, cols: number[], rnd: () => number) {
    const vx = -uz, vz = ux, rows = Math.max(1, Math.round((hv * 2) / 0.5));
    for (let r = 0; r < rows; r++) {
      const col = cols[r % cols.length], v = -hv + (r + 0.5) * (hv * 2 / rows);
      for (let u = -hu + 0.2; u < hu - 0.1; u += 0.28 + rnd() * 0.08) {
        const j = (rnd() - 0.5) * 0.12;
        this.flowers.push({ x: cx + ux * u + vx * (v + j), y: 0.2, z: cz + uz * u + vz * (v + j), s: 0.16 + rnd() * 0.08, c: col });
      }
    }
  }
  shrub(x: number, z: number, r: number, h: number, cone = false) { this.shrubs.push({ x, z, r, h, cone }); }
  build(into: THREE.Object3D) {
    if (this.flowers.length) {
      // in blocks of 60 m, each with its own bounds: only the beds in view are drawn (not all 1,500 blooms of the estate)
      const g = new THREE.IcosahedronGeometry(1, 1);
      const fm = new THREE.MeshStandardMaterial({ roughness: 0.75 }), lm = new THREE.MeshStandardMaterial({ color: 0x2f5a26, roughness: 0.9 });
      const cells = new Map<string, number[]>();
      this.flowers.forEach((f, i) => { const k = `${Math.floor(f.x / 60)},${Math.floor(f.z / 60)}`; let c = cells.get(k); if (!c) cells.set(k, (c = [])); c.push(i); });
      for (const ids of cells.values()) {
        const m = new THREE.InstancedMesh(g, fm, ids.length);
        ids.forEach((fi, i) => {
          const f = this.flowers[fi];
          _m.compose(_p.set(f.x, f.y, f.z), _q.identity(), _s.set(f.s, f.s * 0.75, f.s)); m.setMatrixAt(i, _m);
          m.setColorAt(i, _c.setHex(f.c).offsetHSL(0, 0, (Math.sin(fi * 12.9898) * 0.5) * 0.06));
        });
        m.receiveShadow = true; m.computeBoundingSphere();
        into.add(m);
        // the foliage under the flowers: dark green cushions
        const lv = new THREE.InstancedMesh(g, lm, Math.ceil(ids.length / 3));
        for (let i = 0, k = 0; i < ids.length; i += 3, k++) {
          const f = this.flowers[ids[i]];
          _m.compose(_p.set(f.x, 0.1, f.z), _q.identity(), _s.set(0.32, 0.14, 0.32)); lv.setMatrixAt(k, _m);
        }
        lv.receiveShadow = true; lv.computeBoundingSphere();
        into.add(lv);
      }
    }
    if (this.shrubs.length) {
      const sph = new THREE.SphereGeometry(1, 12, 8), cone = new THREE.ConeGeometry(1, 1, 12);
      const mat = new THREE.MeshStandardMaterial({ color: 0x3d6b2c, roughness: 0.92 });
      for (const kind of [false, true]) {
        const list = this.shrubs.filter((s) => s.cone === kind);
        if (!list.length) continue;
        const m = new THREE.InstancedMesh(kind ? cone : sph, mat, list.length);
        list.forEach((s, i) => {
          _m.compose(_p.set(s.x, kind ? s.h / 2 : s.h * 0.55, s.z), _q.identity(), _s.set(s.r, kind ? s.h : s.h * 0.55, s.r)); m.setMatrixAt(i, _m);
          m.setColorAt(i, _c.setHex(0x3d6b2c).offsetHSL((Math.sin(i * 7.31) * 0.5) * 0.02, 0, (Math.sin(i * 3.7) * 0.5) * 0.06));
        });
        m.castShadow = true; m.receiveShadow = true; m.computeBoundingSphere();
        into.add(m);
      }
    }
  }
}

/** A door-frame metal detector (DFMD) across a footpath gate, with a frisking booth (curtain screen) to one side. */
export function footCheck(B: PropBuilders, into: THREE.Object3D, g: Gate) {
  const { plain, dark } = B;
  const ang = Math.atan2(-g.uz, g.ux);
  const at = (s: number, o: number): P2 => [g.x + g.ux * s + g.nx * o, g.z + g.uz * s + g.nz * o];
  // the arch: two grey side panels with a lit header
  const c = at(0, 2.2);
  for (const sd of [-1, 1]) { const p = at(sd * 0.45, 2.2); dark.box(0.12, 2.1, 0.55, 0xb9bcbf, p[0], 1.05, p[1], ang); B.solids.push({ kind: 'circle', x: p[0], z: p[1], r: 0.2, top: 2.1 }); }
  dark.box(1.05, 0.22, 0.58, 0x9ea2a6, c[0], 2.2, c[1], ang).box(0.3, 0.06, 0.02, 0x2e7d32, c[0] - g.nx * 0.3, 2.2, c[1] - g.nz * 0.3, ang);
  // frisking booth: a low frame with a khaki curtain, and a hand-held detector on a small table
  const f = at(g.w / 2 + 1.6, 3.2);
  plain.box(1.4, 2.0, 0.04, 0xa08a5c, f[0] + g.nx * 0.7, 1.05, f[1] + g.nz * 0.7, ang).box(0.04, 2.0, 1.4, 0xa08a5c, f[0] + g.ux * 0.7, 1.05, f[1] + g.uz * 0.7, ang);
  dark.cyl(0.02, 0.02, 2.1, 0x777777, f[0] + g.ux * 0.7 + g.nx * 0.7, 1.05, f[1] + g.uz * 0.7 + g.nz * 0.7, 6);
  const t = at(-(g.w / 2 + 1.2), 3);
  plain.box(0.8, 0.05, 0.5, 0x6d4c2f, t[0], 0.78, t[1], ang).box(0.05, 0.76, 0.05, 0x3b2a1a, t[0], 0.38, t[1], ang);
  dark.box(0.08, 0.04, 0.35, 0x1b1b1b, t[0], 0.82, t[1], ang + 0.3);
  B.solids.push({ kind: 'circle', x: t[0], z: t[1], r: 0.45, top: 0.8 });
  void into;
}
