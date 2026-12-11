import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export type P2 = [number, number];

/** Render layer seen only by the sun's shadow pass (the game turns it on for the main camera while shadows are
 *  drawn): light stand-ins that cast the shadow of a detailed model, so the detailed one needn't be drawn twice. */
export const SHADOW_ONLY_LAYER = 5;

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const rng = mulberry32(20261209);
export const pick = <T,>(arr: readonly T[], r: () => number = Math.random): T => arr[Math.floor(r() * arr.length)];
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export function angleDiff(a: number, b: number): number {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}
export function hash2(x: number, z: number): number {
  let h = Math.imul(Math.round(x * 10), 73856093) ^ Math.imul(Math.round(z * 10), 19349663);
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995);
  return ((h ^ (h >>> 15)) >>> 0) / 4294967296;
}

export const flatMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.15 });

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _c = new THREE.Color();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const KEEP = ['position', 'normal', 'uv', 'color'];

/** Collects coloured primitives and merges them into one geometry (one draw call). */
export class Builder {
  parts: THREE.BufferGeometry[] = [];

  add(geo: THREE.BufferGeometry, color: THREE.ColorRepresentation, x = 0, y = 0, z = 0,
      rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1): this {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    geo.dispose();
    _e.set(rx, ry, rz);
    _q.setFromEuler(_e);
    _m.compose(_p.set(x, y, z), _q, _s.set(sx, sy, sz));
    g.applyMatrix4(_m);
    _c.set(color);
    const n = g.attributes.position.count;
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { col[i * 3] = _c.r; col[i * 3 + 1] = _c.g; col[i * 3 + 2] = _c.b; }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2), 2));
    if (!g.attributes.normal) g.computeVertexNormals();
    for (const k of Object.keys(g.attributes)) if (!KEEP.includes(k)) g.deleteAttribute(k);
    this.parts.push(g);
    return this;
  }
  /** Box centred at x,y,z. */
  box(w: number, h: number, d: number, color: THREE.ColorRepresentation, x: number, y: number, z: number, ry = 0, rx = 0, rz = 0): this {
    return this.add(new THREE.BoxGeometry(w, h, d), color, x, y, z, rx, ry, rz);
  }
  cyl(rt: number, rb: number, h: number, color: THREE.ColorRepresentation, x: number, y: number, z: number,
      seg = 10, rx = 0, rz = 0, ry = 0): this {
    return this.add(new THREE.CylinderGeometry(rt, rb, h, seg), color, x, y, z, rx, ry, rz);
  }
  sphere(r: number, color: THREE.ColorRepresentation, x: number, y: number, z: number, ws = 10, hs = 7, half = false, sy = 1): this {
    const g = new THREE.SphereGeometry(r, ws, hs, 0, Math.PI * 2, 0, half ? Math.PI / 2 : Math.PI);
    return this.add(g, color, x, y, z, 0, 0, 0, 1, sy, 1);
  }
  /** Raw triangle soup [x,y,z,...] with one colour. */
  tris(positions: number[], color: THREE.ColorRepresentation): this {
    if (positions.length < 9) return this;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
    g.computeVertexNormals();
    return this.add(g, color);
  }
  geometry(): THREE.BufferGeometry {
    if (!this.parts.length) return new THREE.BufferGeometry();
    const g = mergeGeometries(this.parts, false)!;
    this.parts.forEach((p) => p.dispose());
    this.parts = [];
    return g;
  }
  mesh(material: THREE.Material = flatMat): THREE.Mesh {
    return new THREE.Mesh(this.geometry(), material);
  }
}

/* ---------- polyline helpers (points are [x, z]) ---------- */
export function cumulative(pts: P2[]): number[] {
  const c = [0];
  for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
  return c;
}
export interface Sample { x: number; z: number; dx: number; dz: number }
/** Position + unit direction at distance s along a polyline. */
export function sampleAt(pts: P2[], cum: number[], s: number, out: Sample = { x: 0, z: 0, dx: 1, dz: 0 }): Sample {
  const L = cum[cum.length - 1];
  s = clamp(s, 0, L);
  let lo = 1, hi = cum.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (cum[mid] < s) lo = mid + 1; else hi = mid; }
  const a = pts[lo - 1], b = pts[lo];
  const seg = cum[lo] - cum[lo - 1] || 1e-6;
  const t = (s - cum[lo - 1]) / seg;
  out.x = a[0] + (b[0] - a[0]) * t;
  out.z = a[1] + (b[1] - a[1]) * t;
  out.dx = (b[0] - a[0]) / seg;
  out.dz = (b[1] - a[1]) / seg;
  return out;
}
export function pointInPoly(x: number, z: number, pts: P2[]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0], zi = pts[i][1], xj = pts[j][0], zj = pts[j][1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
export function closestOnSeg(px: number, pz: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax, dz = bz - az;
  const l2 = dx * dx + dz * dz || 1e-9;
  const t = clamp(((px - ax) * dx + (pz - az) * dz) / l2, 0, 1);
  return { x: ax + dx * t, z: az + dz * t, t };
}
export function polyArea(pts: P2[]): number {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j][0] + pts[i][0]) * (pts[j][1] - pts[i][1]);
  return a / 2;
}

/** Uniform grid for 2D spatial lookups. */
export class Grid<T> {
  cells = new Map<number, T[]>();
  constructor(public size = 40) {}
  private key(ix: number, iz: number) { return (ix + 2000) * 4096 + (iz + 2000); }
  insertBox(item: T, minx: number, minz: number, maxx: number, maxz: number) {
    const s = this.size;
    for (let ix = Math.floor(minx / s); ix <= Math.floor(maxx / s); ix++)
      for (let iz = Math.floor(minz / s); iz <= Math.floor(maxz / s); iz++) {
        const k = this.key(ix, iz);
        let c = this.cells.get(k);
        if (!c) this.cells.set(k, (c = []));
        c.push(item);
      }
  }
  /** Items in cells overlapping the square of radius r around (x, z). May contain duplicates. */
  query(x: number, z: number, r: number, out: T[] = []): T[] {
    out.length = 0;
    const s = this.size;
    for (let ix = Math.floor((x - r) / s); ix <= Math.floor((x + r) / s); ix++)
      for (let iz = Math.floor((z - r) / s); iz <= Math.floor((z + r) / s); iz++) {
        const c = this.cells.get(this.key(ix, iz));
        if (c) for (const it of c) out.push(it);
      }
    return out;
  }
}

/**
 * scene.updateMatrixWorld() for what can be drawn: hidden branches (far people and cars, closed-off interiors) are
 * skipped instead of recomputing thousands of matrices nobody sees. A skipped branch is flagged, so it is brought up
 * to date the first frame it is shown again. Code that needs a hidden object's place uses getWorldPosition() /
 * updateWorldMatrix(), which refresh it on demand. Use with scene.matrixWorldAutoUpdate = false.
 */
export function updateVisibleMatrices(root: THREE.Object3D, force = false) {
  if (root.matrixAutoUpdate) root.updateMatrix();
  if (root.matrixWorldNeedsUpdate || force) {
    if (root.parent === null) root.matrixWorld.copy(root.matrix);
    else root.matrixWorld.multiplyMatrices(root.parent.matrixWorld, root.matrix);
    root.matrixWorldNeedsUpdate = false;
    force = true;
    // as SkinnedMesh.updateMatrixWorld does: an attached skin follows its mesh (without this, a moved person was drawn
    // where it stood when last refreshed, in its rest pose)
    const sm = root as THREE.SkinnedMesh;
    if (sm.isSkinnedMesh && sm.bindMode === THREE.AttachedBindMode) sm.bindMatrixInverse.copy(sm.matrixWorld).invert();
    else if (sm.isSkinnedMesh) sm.bindMatrixInverse.copy(sm.bindMatrix).invert();
  }
  const ch = root.children;
  for (let i = 0, n = ch.length; i < n; i++) {
    const c = ch[i];
    if (!c.visible) { if (force) c.matrixWorldNeedsUpdate = true; continue; }
    if (c.matrixWorldAutoUpdate || force) updateVisibleMatrices(c, force);
  }
}
