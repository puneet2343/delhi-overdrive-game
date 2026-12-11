import * as THREE from 'three';
import type { TreeRef } from './trees';
import { triMat, TexName } from './materials';
import {
  Builder, Grid, P2, clamp, closestOnSeg, cumulative, hash2, mulberry32, pointInPoly, polyArea, sampleAt,
} from './util';
import { buildLandmarks, Zone } from './landmarks';
import { buildSigns, Atlas } from './signs';
import { Estate, EstateData, Ceiling } from './parliament';

export interface RoadData { p: P2[]; w: number; k: string; n: string; o: 0 | 1; b: 0 | 1; d: 0 | 1; l?: number }
export interface MetroData { p: P2[]; l: number; n: string }
export interface BuildingData { p: P2[]; h: number; n: string }
export interface MapData { credit: string; origin: [number, number]; roads: RoadData[]; buildings: BuildingData[]; water: P2[][]; parks: P2[][]; metro?: MetroData[]; compact?: boolean }

export type Solid =
  /** ramp: the earth-filled lower part of a flyover ramp; its top is the lowest deck height over it, so it walls off
      things beside it at ground level but not those driving up on the deck */
  | { kind: 'poly'; pts: P2[]; minx: number; minz: number; maxx: number; maxz: number; top?: number; ramp?: true }
  | { kind: 'circle'; x: number; z: number; r: number; top?: number; mat?: 'wood' | 'metal' | 'stone' };
/** How tall a solid is (for things in the air): its own height, or a guess (walls ~22 m, trees / posts ~9 m). */
const topOf = (s: Solid) => s.top ?? (s.kind === 'poly' ? 22 : 9);

interface RoadSeg { ax: number; az: number; bx: number; bz: number; hw: number; road: RoadData }

export interface GNode { id: number; x: number; z: number; out: GRef[] }
export interface GEdge { id: number; a: number; b: number; pts: P2[]; cum: number[]; len: number; w: number; oneway: boolean; name: string; bridge: boolean; major: boolean }
export interface GRef { edge: GEdge; forward: boolean }

interface Bridge { pts: P2[]; cum: number[]; len: number; hw: number; H: number; hA: number; hB: number; rA: number; rB: number; minx: number; maxx: number; minz: number; maxz: number; road: RoadData }
/** One piece of raised footpath / median (a quad between two cross-sections): drawn and stood on from the same shape. */
interface PathQuad { pts: P2[]; minx: number; minz: number; maxx: number; maxz: number }
const LAYER_H = 7;

const MAJOR = new Set(['motorway', 'trunk', 'primary', 'secondary', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link']);

function roadMaterial(offset: number, t?: TexName, scale = 0.25) {
  if (t) return triMat({ tex: t, scale, vertexColors: true, offset, planar: true, roughness: t === 'road' ? 0.85 : 0.9, boost: t === 'grass' ? 1.0 : 1.9 });
  return new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -offset, polygonOffsetUnits: -offset * 4 });
}

/** Push a triangle, flipping it so its normal points along (nx, ny, nz). */
function triFacing(out: number[], a: number[], b: number[], c: number[], nx: number, ny: number, nz: number) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
  if (cx * nx + cy * ny + cz * nz < 0) out.push(...a, ...c, ...b);
  else out.push(...a, ...b, ...c);
}

/** Height of the road surface above the ground plane: vehicles and people stand on it, not in it. */
export const ROAD_Y = 0.08;
/** Kerb height: footpaths and medians are raised slabs this much above the carriageway (Delhi kerbs ~15 cm). */
export const KERB_H = 0.15;
export const PATH_Y = ROAD_Y + KERB_H;
/** Bare ground / lawn surface (the ground plane is at 0, park lawns are drawn at 0.02). */
const GRASS_Y = 0.01;
/** Inside the Parliament fence: bare ground at 0, its paths at 0.05 and lawns at 0.06 - stand between them. */
const ESTATE_Y = 0.04;
/** Parliament hall floors are drawn at this height. */
const FLOOR_Y = 0.13;
/** Flyover decks lower than this (above the road) stand on an earth fill between retaining walls; higher ones on a
    box girder carried by piers, so traffic can pass beneath (clearance = deck - girder depth). */
const FILL_MAX = 6;
const GIRDER_D = 1.85;   // deck slab + box girder depth under the road surface
const SLAB_D = 0.35;     // deck slab thickness (the cantilevered edges)

/** Flat ribbon along a polyline at height y (or per-point heights ys). */
function ribbon(out: number[], pts: P2[], hw: number, y: number, ys?: number[]) {
  const n = pts.length;
  const L: number[][] = [], R: number[][] = [];
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let d1x = p[0] - a[0], d1z = p[1] - a[1];
    let d2x = b[0] - p[0], d2z = b[1] - p[1];
    const l1 = Math.hypot(d1x, d1z) || 1, l2 = Math.hypot(d2x, d2z) || 1;
    d1x /= l1; d1z /= l1; d2x /= l2; d2z /= l2;
    if (i === 0) { d1x = d2x; d1z = d2z; }
    if (i === n - 1) { d2x = d1x; d2z = d1z; }
    let tx = d1x + d2x, tz = d1z + d2z;
    const tl = Math.hypot(tx, tz) || 1;
    tx /= tl; tz /= tl;
    const cos = Math.max(0.4, tx * d2x + tz * d2z);
    const nx = -tz / cos, nz = tx / cos; // left normal scaled for miter
    const yy = ys ? ys[i] : y;
    L.push([p[0] + nx * hw, yy, p[1] + nz * hw]);
    R.push([p[0] - nx * hw, yy, p[1] - nz * hw]);
  }
  for (let i = 0; i < n - 1; i++) {
    triFacing(out, L[i], R[i], L[i + 1], 0, 1, 0);
    triFacing(out, R[i], R[i + 1], L[i + 1], 0, 1, 0);
  }
}
/** Elevated deck seen from the side: outer walls (from y-depth up to y+wallH), inner parapet faces, underside. */
function slab(out: number[], pts: P2[], ys: number[], hw: number, depth: number, wallH: number) {
  const n = pts.length;
  const nrm: number[][] = [];
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
    nrm.push([-dz / l, dx / l]);
  }
  for (let i = 1; i < n; i++) {
    const A = pts[i - 1], B = pts[i], ya = ys[i - 1], yb = ys[i], na = nrm[i - 1], nb = nrm[i];
    for (const sd of [-1, 1]) {
      const ax = A[0] + na[0] * hw * sd, az = A[1] + na[1] * hw * sd, bx = B[0] + nb[0] * hw * sd, bz = B[1] + nb[1] * hw * sd;
      const ox = (na[0] + nb[0]) / 2 * sd, oz = (na[1] + nb[1]) / 2 * sd;
      // outer wall
      triFacing(out, [ax, ya - depth, az], [bx, yb - depth, bz], [bx, yb + wallH, bz], ox, 0, oz);
      triFacing(out, [ax, ya - depth, az], [bx, yb + wallH, bz], [ax, ya + wallH, az], ox, 0, oz);
      if (wallH > 0.05) { // inner parapet face, slightly inset
        const ix = -na[0] * 0.3 * sd, iz = -na[1] * 0.3 * sd, jx = -nb[0] * 0.3 * sd, jz = -nb[1] * 0.3 * sd;
        triFacing(out, [ax + ix, ya, az + iz], [bx + jx, yb, bz + jz], [bx + jx, yb + wallH, bz + jz], -ox, 0, -oz);
        triFacing(out, [ax + ix, ya, az + iz], [bx + jx, yb + wallH, bz + jz], [ax + ix, ya + wallH, az + iz], -ox, 0, -oz);
        triFacing(out, [ax, ya + wallH, az], [bx, yb + wallH, bz], [bx + jx, yb + wallH, bz + jz], 0, 1, 0);
        triFacing(out, [ax, ya + wallH, az], [bx + jx, yb + wallH, bz + jz], [ax + ix, ya + wallH, az + iz], 0, 1, 0);
      }
    }
    const l0 = [A[0] + na[0] * hw, ya - depth, A[1] + na[1] * hw], r0 = [A[0] - na[0] * hw, ya - depth, A[1] - na[1] * hw];
    const l1 = [B[0] + nb[0] * hw, yb - depth, B[1] + nb[1] * hw], r1 = [B[0] - nb[0] * hw, yb - depth, B[1] - nb[1] * hw];
    triFacing(out, l0, r0, l1, 0, -1, 0);
    triFacing(out, r0, r1, l1, 0, -1, 0);
  }
}
/** Keep only the parts of a polyline inside a box (long OSM ways run far outside the map). */
function clipLine(pts: P2[], b: { minx: number; maxx: number; minz: number; maxz: number }): P2[][] {
  const out: P2[][] = []; let cur: P2[] = [];
  for (const p of pts) {
    if (p[0] >= b.minx && p[0] <= b.maxx && p[1] >= b.minz && p[1] <= b.maxz) cur.push(p);
    else { if (cur.length > 1) out.push(cur); cur = []; }
  }
  if (cur.length > 1) out.push(cur);
  return out;
}
function disc(out: number[], x: number, z: number, r: number, y: number, seg = 12) {
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
    triFacing(out, [x, y, z], [x + Math.cos(a0) * r, y, z + Math.sin(a0) * r], [x + Math.cos(a1) * r, y, z + Math.sin(a1) * r], 0, 1, 0);
  }
}
function fillPoly(out: number[], pts: P2[], y: number) {
  const clean = dedupe(pts);
  if (clean.length < 3) return;
  const v2 = clean.map((p) => new THREE.Vector2(p[0], p[1]));
  let idx: number[][] = [];
  try { idx = THREE.ShapeUtils.triangulateShape(v2, []); } catch { return; }
  for (const t of idx) {
    const a = clean[t[0]], b = clean[t[1]], c = clean[t[2]];
    triFacing(out, [a[0], y, a[1]], [b[0], y, b[1]], [c[0], y, c[1]], 0, 1, 0);
  }
}
function dedupe(pts: P2[]): P2[] {
  const out: P2[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.abs(q[0] - p[0]) > 0.05 || Math.abs(q[1] - p[1]) > 0.05) out.push(p);
  }
  if (out.length > 2) {
    const a = out[0], b = out[out.length - 1];
    if (Math.abs(a[0] - b[0]) < 0.05 && Math.abs(a[1] - b[1]) < 0.05) out.pop();
  }
  return out;
}

export class World {
  group = new THREE.Group();
  solids = new Grid<Solid>(40);
  roadGrid = new Grid<RoadSeg>(40);
  nodes: GNode[] = [];
  edges: GEdge[] = [];
  bridges: Bridge[] = [];
  /** raised footpaths and medians (the same quads are drawn and stood on) */
  pathGrid = new Grid<PathQuad>(40);
  private _quads: PathQuad[] = [];
  private _hsegs: RoadSeg[] = [];
  private bridgeOf = new Map<RoadData, Bridge>();
  /** inside the Parliament fence (its own lawns / paths are drawn at about road height) */
  private estateFence: { pts: P2[]; minx: number; maxx: number; minz: number; maxz: number } | null = null;
  bounds = { minx: 0, maxx: 0, minz: 0, maxz: 0 };
  minimap!: HTMLCanvasElement;
  readonly mmScale = 3; // metres per minimap pixel
  zones: Zone[] = [];
  signCount = 0;
  /** Far-away tiles are hidden each frame (buildings, windows, trees). */
  private culled: { obj: THREE.Object3D; x: number; z: number; r: number }[] = [];
  cullScale = 1;
  private concrete?: THREE.Material;
  private tileBuilders = new Map<string, { b: Builder; tri: Map<number, number[]> }>();
  private tile(x: number, z: number) {
    const k = `${Math.floor(x / 400)},${Math.floor(z / 400)}`;
    let t = this.tileBuilders.get(k); if (!t) this.tileBuilders.set(k, t = { b: new Builder(), tri: new Map() });
    return t;
  }
  private tileTris(x: number, z: number, color: number) {
    const t = this.tile(x, z); let a = t.tri.get(color); if (!a) t.tri.set(color, a = []); return a;
  }
  /** Merge per-tile concrete (flyovers + metro) into one culled mesh per tile. */
  private flushTiles() {
    for (const t of this.tileBuilders.values()) {
      for (const [c, a] of t.tri) t.b.tris(a, c);
      if (!t.b.parts.length) continue;
      const m = t.b.mesh(this.concrete ??= triMat({ tex: 'plaster2', scale: 0.25, vertexColors: true, roughness: 0.95, boost: 1.35 })); m.castShadow = true; m.receiveShadow = true;
      m.geometry.computeBoundingSphere();
      const c = m.geometry.boundingSphere!.center;
      this.group.add(m);
      this.culled.push({ obj: m, x: c.x, z: c.z, r: 1300 });
    }
    this.tileBuilders.clear();
  }
  addCulled(obj: THREE.Object3D, x: number, z: number, r: number) { this.culled.push({ obj, x, z, r }); }
  update(cx: number, cz: number) {
    for (const c of this.culled) c.obj.visible = Math.hypot(c.x - cx, c.z - cz) < c.r * this.cullScale;
    this.estate?.view(cx, cz);
  }

  /** The Parliament estate (new + old Parliament, grounds), when its data is loaded. */
  estate: Estate | null = null;
  ceilings: Ceiling[] = [];

  constructor(public map: MapData, scene: THREE.Scene, opts: { trees: number; estate?: EstateData | null }) {
    scene.add(this.group);
    this.computeBounds();
    if (!map.compact) {   // the compact map has only CP, Parliament and the flyover: no India Gate etc.
      const lm = buildLandmarks();
      this.zones = lm.zones;
      this.group.add(lm.group);
      lm.solids.forEach((s) => this.addSolid(s));
    }
    if (opts.estate) {
      const est = this.estate = new Estate(opts.estate, map.roads);
      this.group.add(est.group, est.interior);
      est.solids.forEach((s) => this.addSolid(s));
      this.zones.push(...est.zones);
      this.ceilings = est.ceilings;
      if (est.fenceLine.length > 2) this.estateFence = { pts: est.fenceLine, ...bbox(est.fenceLine) };
      const z = est.zones[0];
      if (z) this.addCulled(est.interior, z.x, z.z, 260);
    }

    this.buildGround();
    this.buildRoads();
    this.buildBuildings();
    this.buildEdge();
    this.buildGraph();
    this.buildTrees(opts.trees);
    const signs = buildSigns(this);
    this.signCount = (signs.userData as { count: number }).count;
    this.group.add(signs);
    this.buildMinimap();
  }

  /* ---------------- construction ---------------- */

  private computeBounds() {
    const b = { minx: Infinity, maxx: -Infinity, minz: Infinity, maxz: -Infinity };
    for (const r of this.map.roads) for (const p of r.p) {
      b.minx = Math.min(b.minx, p[0]); b.maxx = Math.max(b.maxx, p[0]);
      b.minz = Math.min(b.minz, p[1]); b.maxz = Math.max(b.maxz, p[1]);
    }
    this.bounds = b;
  }

  addSolid(s: Solid) {
    if (s.kind === 'poly') this.solids.insertBox(s, s.minx, s.minz, s.maxx, s.maxz);
    else this.solids.insertBox(s, s.x - s.r, s.z - s.r, s.x + s.r, s.z + s.r);
  }

  private buildGround() {
    const { minx, maxx, minz, maxz } = this.bounds;
    const w = maxx - minx + 3000, d = maxz - minz + 3000;
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(w, d),
      triMat({ tex: 'grass', scale: 0.18, color: 0x74a86a, boost: 1.1, planar: true }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.set((minx + maxx) / 2, 0, (minz + maxz) / 2);
    ground.receiveShadow = true;
    this.group.add(ground);

    const parks: number[] = [];
    for (const p of this.map.parks) fillPoly(parks, p, 0.02);
    const water: number[] = [];
    for (const p of this.map.water) fillPoly(water, p, 0);
    const pb = new Builder().tris(parks, 0x84c27c);
    const pm = pb.mesh(roadMaterial(1, 'grass', 0.2));
    pm.receiveShadow = true;
    this.group.add(pm);
    const wm = new Builder().tris(water, 0x2f5566).mesh(
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.06, metalness: 0.1, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 }),
    );
    this.group.add(wm);
    // Water slows vehicles: treat water polygons as "soft" via a list.
    this.waterPolys = this.map.water.map((p) => ({ pts: p, ...bbox(p) }));
  }
  waterPolys: { pts: P2[]; minx: number; minz: number; maxx: number; maxz: number }[] = [];

  private buildRoads() {
    const minor: number[] = [], major: number[] = [], paving: number[] = [], marks: number[] = [];
    // every road into the lookup grid first: footpaths and markings below are cut where another road crosses
    for (const r of this.map.roads) {
      const hw = r.w / 2;
      for (let i = 1; i < r.p.length; i++) {
        const a = r.p[i - 1], b = r.p[i];
        const seg: RoadSeg = { ax: a[0], az: a[1], bx: b[0], bz: b[1], hw, road: r };
        this.roadGrid.insertBox(seg, Math.min(a[0], b[0]) - hw, Math.min(a[1], b[1]) - hw, Math.max(a[0], b[0]) + hw, Math.max(a[1], b[1]) + hw);
      }
      if (r.b) this.addBridge(r);
    }
    this.finishBridges();
    for (const r of this.map.roads) {
      if (r.b) continue;
      const hw = r.w / 2;
      if (!r.d) { ribbon(paving, r.p, hw, ROAD_Y); continue; }
      const target = MAJOR.has(r.k) ? major : minor;
      ribbon(target, r.p, hw, ROAD_Y);
      disc(target, r.p[0][0], r.p[0][1], hw, ROAD_Y);
      disc(target, r.p[r.p.length - 1][0], r.p[r.p.length - 1][1], hw, ROAD_Y);
      if (r.w >= 8) this.roadMarkings(marks, r, r.p, () => ROAD_Y);
    }
    const add = (arr: number[], color: number, offset: number, t?: TexName, scale = 0.25) => {
      const m = new Builder().tris(arr, color).mesh(roadMaterial(offset, t, scale));
      m.receiveShadow = true;
      this.group.add(m);
    };
    // pave texture is warm brick: tint it cool so footpaths read as grey stone, not orange
    add(paving, 0xd1efff, 3, 'pave', 0.4);
    add(minor, 0xbdbdbd, 4, 'road', 0.2);
    add(major, 0xa8a8a8, 5, 'road', 0.2);
    this.buildFootpaths();
    this.buildBridgeMeshes(marks);
    add(marks, 0xf0efe6, 7);
    this.buildMetro();
  }

  /**
   * Lane markings painted on the asphalt (4 mm proud, never floating): solid edge lines, a dashed centre line on
   * two-way roads, dashed lane lines on one-ways. Cut out where another road crosses (the junction box) and, on decks,
   * following the deck height `yAt(s)`.
   */
  private roadMarkings(out: number[], r: RoadData, pts: P2[], yAt: (s: number) => number, deck = false) {
    const cum = cumulative(pts), L = cum[cum.length - 1], hw = r.w / 2;
    if (L < 6) return;
    const s0 = { x: 0, z: 0, dx: 1, dz: 0 }, s1 = { x: 0, z: 0, dx: 1, dz: 0 };
    const clear = (x: number, z: number) => deck || !this.carriagewayAt(x, z, r, 0.4);
    const stripe = (off: number, a: number, b: number, half: number) => {
      sampleAt(pts, cum, a, s0); sampleAt(pts, cum, b, s1);
      const ax = s0.x - s0.dz * off, az = s0.z + s0.dx * off, bx = s1.x - s1.dz * off, bz = s1.z + s1.dx * off;
      if (!clear(ax, az) || !clear(bx, bz)) return;
      const ya = yAt(a) + 0.004, yb = yAt(b) + 0.004;
      const nax = -s0.dz * half, naz = s0.dx * half, nbx = -s1.dz * half, nbz = s1.dx * half;
      triFacing(out, [ax + nax, ya, az + naz], [ax - nax, ya, az - naz], [bx + nbx, yb, bz + nbz], 0, 1, 0);
      triFacing(out, [ax - nax, ya, az - naz], [bx - nbx, yb, bz - nbz], [bx + nbx, yb, bz + nbz], 0, 1, 0);
    };
    // dashes: 3 m paint, 6 m gap
    const dashed = (off: number) => { for (let s = 4; s + 3 < L - 4; s += 9) stripe(off, s, s + 3, 0.075); };
    // solid edge lines, in 3 m pieces so they bend with the road and stop at junctions
    const edge = deck ? hw - 0.75 : hw - 0.35;
    for (let s = 1; s < L - 1; s += 3) { const e = Math.min(L - 1, s + 3); stripe(edge, s, e, 0.06); stripe(-edge, s, e, 0.06); }
    if (!r.o) dashed(0);
    else {
      const lanes = Math.max(1, Math.round((r.w - (deck ? 1.5 : 0.7)) / 3.4));
      for (let k = 1; k < lanes; k++) dashed(-hw + (r.w * k) / lanes);
    }
  }

  /** On the carriageway of a drivable road other than `self` (flyover decks count only where they are low enough
      to sit on their earth fill: under a girder deck the ground carries on). */
  private carriagewayAt(x: number, z: number, self: RoadData | null, margin = 0): boolean {
    for (const seg of this.roadGrid.query(x, z, 0, this._segs)) {
      const r = seg.road;
      if (r === self || !r.d) continue;
      const c = closestOnSeg(x, z, seg.ax, seg.az, seg.bx, seg.bz);
      if (Math.hypot(x - c.x, z - c.z) >= seg.hw + margin) continue;
      if (r.b) {
        const b = this.bridgeOf.get(r);
        if (b && this.deckY(b, this.bridgeS(b, x, z).s) - ROAD_Y > FILL_MAX) continue;
      }
      return true;
    }
    return false;
  }

  /**
   * Raised footpaths: a 15 cm kerb face up from the asphalt, a paved top, and an outer face down to the ground.
   * Each side's width adapts: where the neighbouring carriageway of a dual road is close, the two sides' paths meet
   * and form the median; where another road crosses (a junction) the path stops with a kerb end. The same quads go
   * into pathGrid, so heightAt() stands people and cars on exactly what is drawn.
   */
  private buildFootpaths() {
    const top: number[] = [], faces: number[] = [];
    const STEP = 2.5;
    for (const r of this.map.roads) {
      if (!r.d || r.b) continue;
      const hw = r.w / 2, FW = r.w >= 8 ? 3.2 : 2.6;
      const cum = cumulative(r.p), L = cum[cum.length - 1];
      if (L < 1) continue;
      const n = Math.max(1, Math.ceil(L / STEP));
      const P: { x: number; z: number; tx: number; tz: number }[] = [];
      const a = { x: 0, z: 0, dx: 1, dz: 0 }, b = { x: 0, z: 0, dx: 1, dz: 0 }, m = { x: 0, z: 0, dx: 1, dz: 0 };
      for (let i = 0; i <= n; i++) {
        const s = (L * i) / n;
        sampleAt(r.p, cum, s, m); sampleAt(r.p, cum, Math.max(0, s - 1), a); sampleAt(r.p, cum, Math.min(L, s + 1), b);
        let tx = b.x - a.x, tz = b.z - a.z; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
        P.push({ x: m.x, z: m.z, tx, tz });
      }
      for (const sd of [1, -1]) {
        const W: number[] = P.map((p) => {
          const nx = -p.tz * sd, nz = p.tx * sd;
          const at = (o: number) => this.carriagewayAt(p.x + nx * (hw + o), p.z + nz * (hw + o), r);
          if (at(0.15)) return 0;   // junction: the crossing road's carriageway is right here
          for (const c of [FW, 2.2, 1.4, 0.8, 0.35]) if (!at(c) && !at(c * 0.5)) return c;
          return 0;
        });
        const I = (i: number) => { const p = P[i]; return [p.x - p.tz * sd * hw, p.z + p.tx * sd * hw]; };
        const O = (i: number) => { const p = P[i], o = hw + W[i]; return [p.x - p.tz * sd * o, p.z + p.tx * sd * o]; };
        for (let i = 0; i < n; i++) {
          if (!W[i] || !W[i + 1]) continue;
          const i0 = I(i), i1 = I(i + 1), o0 = O(i), o1 = O(i + 1);
          const nx = -P[i].tz * sd, nz = P[i].tx * sd;
          // paved top
          triFacing(top, [i0[0], PATH_Y, i0[1]], [i1[0], PATH_Y, i1[1]], [o1[0], PATH_Y, o1[1]], 0, 1, 0);
          triFacing(top, [i0[0], PATH_Y, i0[1]], [o1[0], PATH_Y, o1[1]], [o0[0], PATH_Y, o0[1]], 0, 1, 0);
          // kerb face towards the road (from just under the asphalt, so no seam) and the outer edge down to the ground
          const y0 = ROAD_Y - 0.03;
          triFacing(faces, [i0[0], y0, i0[1]], [i1[0], y0, i1[1]], [i1[0], PATH_Y, i1[1]], -nx, 0, -nz);
          triFacing(faces, [i0[0], y0, i0[1]], [i1[0], PATH_Y, i1[1]], [i0[0], PATH_Y, i0[1]], -nx, 0, -nz);
          triFacing(faces, [o0[0], 0, o0[1]], [o1[0], 0, o1[1]], [o1[0], PATH_Y, o1[1]], nx, 0, nz);
          triFacing(faces, [o0[0], 0, o0[1]], [o1[0], PATH_Y, o1[1]], [o0[0], PATH_Y, o0[1]], nx, 0, nz);
          // kerb ends where the path stops (junction mouth / end of the street)
          const cap = (p: number[], q: number[], fx: number, fz: number) => {
            triFacing(faces, [p[0], y0, p[1]], [q[0], y0, q[1]], [q[0], PATH_Y, q[1]], fx, 0, fz);
            triFacing(faces, [p[0], y0, p[1]], [q[0], PATH_Y, q[1]], [p[0], PATH_Y, p[1]], fx, 0, fz);
          };
          if (i === 0 || !W[i - 1]) cap(i0, o0, -P[i].tx, -P[i].tz);
          if (i + 1 === n || !W[i + 2]) cap(i1, o1, P[i + 1].tx, P[i + 1].tz);
          const pts: P2[] = [[i0[0], i0[1]], [i1[0], i1[1]], [o1[0], o1[1]], [o0[0], o0[1]]];
          const q: PathQuad = { pts, ...bbox(pts) };
          this.pathGrid.insertBox(q, q.minx, q.minz, q.maxx, q.maxz);
        }
      }
    }
    const tm = new Builder().tris(top, 0xc6e4f4).mesh(roadMaterial(3, 'pave', 0.4));
    tm.receiveShadow = true;
    const fm = new Builder().tris(faces, 0xd9d6cf).mesh(triMat({ tex: 'plaster2', scale: 0.5, vertexColors: true, roughness: 0.92, boost: 1.3 }));
    fm.receiveShadow = true;
    this.group.add(tm, fm);
  }

  private bridgeRoads: RoadData[] = [];
  private addBridge(r: RoadData) { this.bridgeRoads.push(r); }

  /** Join OSM flyover pieces: an end touching another bridge stays up; a free end ramps to the ground. */
  private finishBridges() {
    const key = (p: P2) => `${p[0]},${p[1]}`;
    const at = new Map<string, number[]>();   // vertex -> deck heights of bridges through it
    for (const r of this.bridgeRoads) {
      const H = LAYER_H * Math.max(1, r.l ?? 1);
      r.p.forEach((p) => { const k = key(p); let a = at.get(k); if (!a) at.set(k, a = []); a.push(H); });
    }
    for (const r of this.bridgeRoads) {
      const H = LAYER_H * Math.max(1, r.l ?? 1);
      const cum = cumulative(r.p), len = cum[cum.length - 1];
      if (len < 1) continue;
      const endH = (p: P2) => {
        const a = at.get(key(p))!;
        if (a.length < 2) return 0;               // only this way: free end -> ground
        const others = a.slice(); others.splice(others.indexOf(H), 1);
        return Math.max(...others);
      };
      const hA = endH(r.p[0]), hB = endH(r.p[r.p.length - 1]);
      const need = (h: number) => (Math.abs(h - H) < 0.1 ? 0 : h === 0 ? 95 : 55);
      let rA = need(hA), rB = need(hB);
      if (rA + rB > len * 0.9) { const k = (len * 0.9) / (rA + rB); rA *= k; rB *= k; }
      const b = bbox(r.p), m = r.w / 2 + 1;
      const br: Bridge = { pts: r.p, cum, len, hw: r.w / 2, H, hA, hB, rA, rB, minx: b.minx - m, maxx: b.maxx + m, minz: b.minz - m, maxz: b.maxz + m, road: r };
      this.bridges.push(br);
      this.bridgeOf.set(r, br);
    }
  }

  /** Road surface height of a flyover deck at distance s along it: meets the ground road flush at a ramp foot. */
  deckY(b: Bridge, s: number) {
    const p = this.bridgeProfile(b, s);
    return p + ROAD_Y + 0.04 * clamp(p, 0, 1);
  }
  /** Nearest point of a flyover's centre line: distance along it (s) and sideways (d). */
  bridgeS(b: Bridge, x: number, z: number) {
    let d = Infinity, s = 0;
    for (let i = 1; i < b.pts.length; i++) {
      const a = b.pts[i - 1], c = b.pts[i];
      const cc = closestOnSeg(x, z, a[0], a[1], c[0], c[1]);
      const dd = Math.hypot(x - cc.x, z - cc.z);
      if (dd < d) { d = dd; s = b.cum[i - 1] + cc.t * (b.cum[i] - b.cum[i - 1]); }
    }
    return { s, d };
  }

  bridgeProfile(b: Bridge, s: number) {
    const sm = (t: number) => t * t * (3 - 2 * t);
    const tA = b.rA > 0 ? sm(clamp(s / b.rA, 0, 1)) : 1;
    const tB = b.rB > 0 ? sm(clamp((b.len - s) / b.rB, 0, 1)) : 1;
    return b.H + (b.hA - b.H) * (1 - tA) + (b.hB - b.H) * (1 - tB);
  }

  /** True when a ground (non-bridge) road passes under this point. */
  private groundRoadAt(x: number, z: number, margin: number) {
    for (const seg of this.roadGrid.query(x, z, 30, this._segs)) {
      if (seg.road.b) continue;
      const c = closestOnSeg(x, z, seg.ax, seg.az, seg.bx, seg.bz);
      if (Math.hypot(x - c.x, z - c.z) < seg.hw + margin) return true;
    }
    return false;
  }

  /**
   * Flyovers as built structures. Every 2 m a cross-section is swept along the deck:
   *  - low ramp ends: an earth fill between vertical retaining walls (solid: you can't drive into or under them);
   *  - higher up: a 35 cm deck slab cantilevered over a 1.85 m box girder, carried every ~26 m by a pier (footing,
   *    round column, hammerhead cap, bearings), with an abutment where the fill ends and the girder starts;
   *  - both edges: New-Jersey concrete crash barriers, rising from a kerb at the ramp foot to 95 cm.
   * The deck surface, barrier faces and solids all come from the same deckY() profile that heightAt() uses.
   */
  private buildBridgeMeshes(marks: number[]) {
    const deck: number[] = [], joints: number[] = [];
    const WALL = 0xc4bba7, BARRIER = 0xdcd7cc, SLAB = 0xb9b3a6, GIRDER = 0xaaa497, PIER = 0xb3ada1, CAP = 0xa59f92;
    const m = { x: 0, z: 0, dx: 1, dz: 0 }, a = { x: 0, z: 0, dx: 1, dz: 0 }, c = { x: 0, z: 0, dx: 1, dz: 0 };
    for (const b of this.bridges) {
      const hw = b.hw, n = Math.max(1, Math.ceil(b.len / 2));
      const P: { x: number; z: number; tx: number; tz: number; y: number; fill: boolean; h: number }[] = [];
      for (let i = 0; i <= n; i++) {
        const s = (b.len * i) / n;
        sampleAt(b.pts, b.cum, s, m); sampleAt(b.pts, b.cum, Math.max(0, s - 1), a); sampleAt(b.pts, b.cum, Math.min(b.len, s + 1), c);
        let tx = c.x - a.x, tz = c.z - a.z; const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
        const y = this.deckY(b, s), up = y - ROAD_Y;
        const k = clamp((up - 0.1) / 0.5, 0, 1);
        P.push({ x: m.x, z: m.z, tx, tz, y, fill: up < FILL_MAX && !this.groundRoadAt(m.x, m.z, 1.5), h: 0.95 * k * k * (3 - 2 * k) });
      }
      // a point of the cross-section: q metres out from the centre line on side sd, v above the deck surface
      const at = (i: number, sd: number, q: number, v: number) => { const p = P[i]; return [p.x - p.tz * sd * q, p.y + v, p.z + p.tx * sd * q]; };
      /** sweep a cross-section profile [q, v][] (ordered so the outside is on the left) from sample i to i + 1 */
      const sweep = (i: number, sd: number, prof: (j: number) => number[][], colors: number[]) => {
        const A = prof(i), B = prof(i + 1), p = P[i], nx = -p.tz * sd, nz = p.tx * sd;
        const tris = (col: number) => this.tileTris(p.x, p.z, col);
        for (let k = 0; k < A.length - 1; k++) {
          const dq = A[k + 1][0] - A[k][0], dv = A[k + 1][1] - A[k][1];
          if (Math.abs(dq) + Math.abs(dv) < 1e-4 && Math.abs(B[k + 1][0] - B[k][0]) + Math.abs(B[k + 1][1] - B[k][1]) < 1e-4) continue;
          const Nq = dv, Nv = -dq, out = tris(colors[k]);
          const a0 = at(i, sd, A[k][0], A[k][1]), a1 = at(i, sd, A[k + 1][0], A[k + 1][1]);
          const b0 = at(i + 1, sd, B[k][0], B[k][1]), b1 = at(i + 1, sd, B[k + 1][0], B[k + 1][1]);
          triFacing(out, a0, b0, b1, Nq * nx, Nv, Nq * nz);
          triFacing(out, a0, b1, a1, Nq * nx, Nv, Nq * nz);
        }
      };
      const barrier = (h: number) => [[hw, h], [hw - 0.2, h], [hw - 0.26, 0.35 * h], [hw - 0.42, 0.08 * h], [hw - 0.45, 0]];
      const fillProf = (j: number) => [[hw, -P[j].y], ...barrier(P[j].h)];
      const girderProf = (j: number) => [[0, -GIRDER_D], [hw - 1.6, -GIRDER_D], [hw - 1.25, -SLAB_D], [hw, -SLAB_D], ...barrier(P[j].h)];
      const FILL_COL = [WALL, BARRIER, BARRIER, BARRIER, BARRIER, BARRIER];
      const GIRDER_COL = [GIRDER, GIRDER, SLAB, SLAB, BARRIER, BARRIER, BARRIER, BARRIER, BARRIER];
      let sincePier = 13, chunk: number[] = [];
      const flushChunk = () => {
        if (chunk.length >= 2) {   // solid walls of the earth-filled ramp (only for things beside it, not on it)
          const L: P2[] = [], R: P2[] = [];
          for (const j of chunk) { const l = at(j, 1, hw + 0.05, 0), r = at(j, -1, hw + 0.05, 0); L.push([l[0], l[2]]); R.push([r[0], r[2]]); }
          const pts = [...L, ...R.reverse()];
          this.addSolid({ kind: 'poly', pts, ...bbox(pts), top: Math.min(...chunk.map((j) => P[j].y)), ramp: true });
        }
        chunk = [];
      };
      for (let i = 0; i < n; i++) {
        const p0 = P[i], p1 = P[i + 1];
        // road surface across the full width (the barrier bases sit on it)
        const l0 = at(i, 1, hw, 0), r0 = at(i, -1, hw, 0), l1 = at(i + 1, 1, hw, 0), r1 = at(i + 1, -1, hw, 0);
        triFacing(deck, l0, r0, l1, 0, 1, 0); triFacing(deck, r0, r1, l1, 0, 1, 0);
        const fill = p0.fill && p1.fill;
        for (const sd of [1, -1]) sweep(i, sd, fill ? fillProf : girderProf, fill ? FILL_COL : GIRDER_COL);
        if (fill && Math.min(p0.y, p1.y) - ROAD_Y >= 0.5) { chunk.push(i); if (chunk.length >= 4) { chunk.push(i + 1); flushChunk(); } }
        else { if (chunk.length) chunk.push(i); flushChunk(); }
        const ang = Math.atan2(p1.z - p0.z, p1.x - p0.x);
        // abutment: where the fill ends and the girder span begins, a wall across under the deck end
        if (i > 0 && p0.fill !== P[i - 1].fill && p0.y - ROAD_Y > 1) {
          const into = p0.fill ? 0.5 : -0.5;
          const tb = this.tile(p0.x, p0.z).b, H = p0.y - SLAB_D;
          tb.box(1.0, H, 2 * hw, WALL, p0.x + p0.tx * into, H / 2, p0.z + p0.tz * into, -ang);
        }
        sincePier += Math.hypot(p1.x - p0.x, p1.z - p0.z);
        if (!fill && sincePier >= 26 && p1.y - GIRDER_D > 2.5 && !this.groundRoadAt(p1.x, p1.z, 1.5)) {
          sincePier = 0;
          const tb = this.tile(p1.x, p1.z).b, capTop = p1.y - GIRDER_D - 0.12, capH = 1.0, colH = capTop - capH;
          tb.box(2.6, 0.3, 2.6, PIER, p1.x, 0.15, p1.z, -ang);                               // footing
          tb.cyl(0.8, 0.85, colH, PIER, p1.x, colH / 2, p1.z, 16);                           // column
          tb.box(2.0, capH, 2 * (hw - 1.1), CAP, p1.x, colH + capH / 2, p1.z, -ang);         // hammerhead cap
          for (const sd of [1, -1]) {                                                        // bearings under the girder webs
            const bx = p1.x - p1.tz * sd * (hw - 2.0), bz = p1.z + p1.tx * sd * (hw - 2.0);
            tb.box(0.6, 0.12, 0.6, 0x55524c, bx, capTop + 0.06, bz, -ang);
          }
          this.addSolid({ kind: 'circle', x: p1.x, z: p1.z, r: 0.95, top: capTop });
          // expansion joint across the deck over the pier
          const jl = at(i + 1, 1, hw - 0.45, 0.003), jr = at(i + 1, -1, hw - 0.45, 0.003);
          const jx = p1.tx * 0.12, jz = p1.tz * 0.12;
          triFacing(joints, [jl[0] - jx, jl[1], jl[2] - jz], [jr[0] - jx, jr[1], jr[2] - jz], [jr[0] + jx, jr[1], jr[2] + jz], 0, 1, 0);
          triFacing(joints, [jl[0] - jx, jl[1], jl[2] - jz], [jr[0] + jx, jr[1], jr[2] + jz], [jl[0] + jx, jl[1], jl[2] + jz], 0, 1, 0);
        }
      }
      if (chunk.length) chunk.push(n);
      flushChunk();
      this.roadMarkings(marks, b.road, b.pts, (s) => this.deckY(b, s), true);
    }
    const deckMesh = new Builder().tris(deck, 0xa8a8a8).mesh(roadMaterial(5, 'road', 0.2));
    deckMesh.receiveShadow = true;
    const jointMesh = new Builder().tris(joints, 0x2e2e2e).mesh(roadMaterial(6));
    this.group.add(deckMesh, jointMesh);
  }

  /** Elevated Delhi Metro viaduct: U-girder deck, track bed, single-column piers. */
  private buildMetro() {
    const box = { minx: this.bounds.minx - 50, maxx: this.bounds.maxx + 50, minz: this.bounds.minz - 50, maxz: this.bounds.maxz + 50 };
    const s = { x: 0, z: 0, dx: 1, dz: 0 };
    for (const m of this.map.metro ?? []) for (const line of clipLine(m.p, box)) {
      const cum = cumulative(line), L = cum[cum.length - 1];
      if (L < 5) continue;
      const y = 11 + (m.l - 1) * 3;
      const pts: P2[] = [], ys: number[] = [];
      for (let d = 0; d < L; d += 6) { sampleAt(line, cum, d, s); pts.push([s.x, s.z]); ys.push(y); }
      sampleAt(line, cum, L, s); pts.push([s.x, s.z]); ys.push(y);
      for (let i0 = 0; i0 < pts.length - 1; i0 += 10) {
        const P = pts.slice(i0, i0 + 11), Y = ys.slice(i0, i0 + 11);
        slab(this.tileTris(P[0][0], P[0][1], 0xcdc8bc), P, Y, 4.5, 1.6, 1.3);
        ribbon(this.tileTris(P[0][0], P[0][1], 0x77726a), P, 4.2, 0, Y.map((v) => v + 0.05));
      }
      for (let i = 0; i < pts.length; i += 5) {
        const [px, pz] = pts[i];
        if (this.groundRoadAt(px, pz, 1)) continue;
        const a = pts[Math.min(pts.length - 1, i + 1)], ang = Math.atan2(a[1] - pz, a[0] - px);
        const tb = this.tile(px, pz).b;
        tb.box(2, y - 2.2, 2, 0xbdb7ab, px, (y - 2.2) / 2, pz, -ang);
        tb.box(2.4, 1.4, 7, 0xb3ada1, px, y - 2.3, pz, -ang);
        this.addSolid({ kind: 'circle', x: px, z: pz, r: 1.3 });
      }
    }
    this.flushTiles();
  }

  /**
   * The edge of the playable map: a green site-hoarding fence (solid) 60 m past the last road, and beyond it rows of
   * plain city blocks so the city carries on to the horizon instead of an empty grass plain. One mesh each.
   */
  private buildEdge() {
    const b = this.bounds, M = 60;
    const E = { x0: b.minx - M, x1: b.maxx + M, z0: b.minz - M, z1: b.maxz + M };
    const corners: P2[] = [[E.x0, E.z0], [E.x1, E.z0], [E.x1, E.z1], [E.x0, E.z1]];
    const fence = new Builder();
    const H = 2.6;
    for (let i = 0; i < 4; i++) {
      const a = corners[i], c = corners[(i + 1) % 4];
      const L = Math.hypot(c[0] - a[0], c[1] - a[1]), ux = (c[0] - a[0]) / L, uz = (c[1] - a[1]) / L, ang = Math.atan2(-uz, ux);
      const n = Math.ceil(L / 3);
      for (let k = 0; k < n; k++) {
        const m = (k + 0.5) * (L / n), x = a[0] + ux * m, z = a[1] + uz * m;
        fence.box(L / n - 0.06, H - 0.3, 0.06, k % 2 ? 0x2f6b3a : 0x2a6335, x, 0.15 + (H - 0.3) / 2, z, ang);   // green sheet panels
        fence.box(L / n, 0.22, 0.08, 0xf2f2ee, x, H - 0.05, z, ang);                                         // white top rail
        fence.box(0.12, H + 0.1, 0.12, 0x5b5f63, a[0] + ux * k * (L / n), (H + 0.1) / 2, a[1] + uz * k * (L / n));   // posts
      }
      // solid: a thin slab along the side, with the fence's height
      const nx = -uz, nz = ux, t = 0.3;
      const pts: P2[] = [[a[0] - nx * t, a[1] - nz * t], [c[0] - nx * t, c[1] - nz * t], [c[0] + nx * t, c[1] + nz * t], [a[0] + nx * t, a[1] + nz * t]];
      const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
      this.addSolid({ kind: 'poly', pts, minx: Math.min(...xs), maxx: Math.max(...xs), minz: Math.min(...zs), maxz: Math.max(...zs), top: H });
    }
    const fm = fence.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.2 }));
    fm.receiveShadow = true;
    this.group.add(fm);

    // the city beyond: blocks in rows outside the fence (facade texture with window rows, roof in plain grey)
    const cv = document.createElement('canvas'); cv.width = 128; cv.height = 128;
    const g = cv.getContext('2d')!;
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, 128, 128);
    for (let f = 0; f < 4; f++) for (let w = 0; w < 4; w++) {
      g.fillStyle = (f * 7 + w * 3) % 5 === 0 ? '#9fb3c4' : '#5d6f80';
      g.fillRect(w * 32 + 8, f * 32 + 9, 16, 15);
      g.fillStyle = '#d8d4cc'; g.fillRect(w * 32 + 6, f * 32 + 24, 20, 2);   // sills
    }
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, 128, 3);
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.anisotropy = 4;
    const pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [];
    const cc = new THREE.Color();
    const quad = (p: number[][], n: number[], uvs: number[][], c: THREE.Color) => {
      const o = pos.length / 3;
      for (let i = 0; i < 4; i++) { pos.push(...p[i]); nor.push(...n); uv.push(...uvs[i]); col.push(c.r, c.g, c.b); }
      idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
    };
    const palette = [0xe9e5dc, 0xf1eee7, 0xd6d1c6, 0xe2dccd, 0xc9c3b4, 0xd9cdb8, 0xe8d9c0, 0xc2c6ca];
    const rnd = mulberry32(911);
    const block = (cx: number, cz: number, w: number, d: number, h: number, ang: number) => {
      const ux = Math.cos(ang), uz = Math.sin(ang), vx = -uz, vz = ux;
      const P = (a: number, bb: number, y: number) => [cx + ux * a + vx * bb, y, cz + uz * a + vz * bb];
      cc.setHex(palette[Math.floor(rnd() * palette.length)]);
      const sides: [number, number, number, number, number][] = [[-w / 2, -d / 2, w / 2, -d / 2, w], [w / 2, -d / 2, w / 2, d / 2, d], [w / 2, d / 2, -w / 2, d / 2, w], [-w / 2, d / 2, -w / 2, -d / 2, d]];
      for (const [a0, b0, a1, b1, len] of sides) {
        const ex = (a1 - a0), eb = (b1 - b0), el = Math.hypot(ex, eb);
        // outward normal in world space
        const lnx = eb / el, lnb = -ex / el, nx = ux * lnx + vx * lnb, nz = uz * lnx + vz * lnb;
        quad([P(a0, b0, 0), P(a0, b0, h), P(a1, b1, h), P(a1, b1, 0)], [nx, 0, nz], [[0, 0], [0, h / 14], [len / 12, h / 14], [len / 12, 0]], cc);   // wound to face outwards
      }
      const r = cc.clone().multiplyScalar(0.72);
      quad([P(-w / 2, -d / 2, h), P(-w / 2, d / 2, h), P(w / 2, d / 2, h), P(w / 2, -d / 2, h)], [0, 1, 0], [[0.5, 0.99], [0.5, 0.99], [0.5, 0.99], [0.5, 0.99]], r);
    };
    let count = 0;
    for (let i = 0; i < 4; i++) {
      const a = corners[i], c = corners[(i + 1) % 4];
      const L = Math.hypot(c[0] - a[0], c[1] - a[1]), ux = (c[0] - a[0]) / L, uz = (c[1] - a[1]) / L;
      // the outward side: corners run round the rectangle, outward is to the right of the edge direction here
      let nx = uz, nz = -ux;
      const mx = (a[0] + c[0]) / 2 + nx, mz = (a[1] + c[1]) / 2 + nz;
      if (mx > E.x0 && mx < E.x1 && mz > E.z0 && mz < E.z1) { nx = -nx; nz = -nz; }
      const ang = Math.atan2(uz, ux);
      for (const [off, step, hMin, hMax] of [[28, 34, 10, 26], [72, 40, 14, 34], [130, 46, 18, 46], [220, 60, 22, 60], [360, 80, 30, 80]] as const) {
        for (let m = -off; m < L + off; m += step * (0.8 + rnd() * 0.4)) {
          const w = step * (0.55 + rnd() * 0.3), d = 14 + rnd() * 12, h = hMin + rnd() * (hMax - hMin);
          const o = off + rnd() * 10;
          block(a[0] + ux * m + nx * o, a[1] + uz * m + nz * o, w, d, h, ang);
          count++;
        }
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(idx);
    geo.computeBoundingSphere();
    const city = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, vertexColors: true, roughness: 0.9 }));
    city.receiveShadow = false; city.castShadow = false;
    this.group.add(city);
    this.edgeBlocks = count;
  }
  edgeBlocks = 0;

  private buildBuildings() {
    // Buildings are grouped into 300 m tiles so off-screen tiles are culled (and skipped in the
    // shadow pass). Windows are single flat quads, not boxes (6x fewer triangles).
    interface Tile { walls: number[][]; roofs: number[]; wins: number[]; shops: number[]; details: Builder }
    const tiles = new Map<string, Tile>();
    const tileAt = (x: number, z: number) => {
      const key = `${Math.floor(x / 300)},${Math.floor(z / 300)}`;
      let t = tiles.get(key);
      if (!t) tiles.set(key, t = { walls: [[], [], [], [], [], [], []], roofs: [], wins: [], shops: [], details: new Builder() });
      return t;
    };
    // neutral city colours (off-white, cream, light and cool greys); index 6 = Connaught Place white
    const palette = [0xe9e5dc, 0xf1eee7, 0xd6d1c6, 0xe2dccd, 0xbcbfc2, 0xc9cdd1, 0xf6f3ec];
    // Connaught Place: two rings of white Georgian blocks with ground-floor colonnades
    const CP = { x: -952, z: -2210 };
    const shopAtlas: Atlas[] = [new Atlas(512, 112, 4, 24)];
    const SHOPS = ['SHARMA SWEETS', 'DELHI BOOK DEPOT', 'GUPTA OPTICALS', 'ROYAL TAILORS', 'CAFE CENTRAL', 'MOBILE HUB', 'KAPOOR JEWELLERS',
      'PUNJABI RASOI', 'FASHION POINT', 'SHOE PALACE', 'RAJ ELECTRONICS', 'CHAI ADDA', 'KHADI EMPORIUM', 'SILVER ARTS', 'TRAVEL DESK',
      'LASSI CORNER', 'AGARWAL SAREES', 'VERMA WATCH CO.', 'HOTEL SAPNA', 'BOOK NOOK', 'SPORTS ZONE', 'MEHTA PHARMACY', 'PAPER & INK', 'SOUTH CAFE',
      'DENIM STREET', 'KULFI HOUSE', 'PHOTO STUDIO', 'MUSIC WORLD', 'LEATHER ART', 'SPICE ROUTE', 'GIFT GALLERY', 'TEA HOUSE'];
    const SHOP_BG = ['#0d3b66', '#8c1c13', '#1d6b44', '#f2c14e', '#ffffff', '#222831', '#5b2a86', '#0f7173'];
    let shopN = 0;
    for (const b of this.map.buildings) {
      const pts = dedupe(b.p);
      if (pts.length < 3) continue;
      const area = Math.abs(polyArea(pts));
      if (area < 12) continue;
      let cx = 0, cz = 0;
      for (const p of pts) { cx += p[0]; cz += p[1]; }
      cx /= pts.length; cz /= pts.length;
      if (this.zones.some((z) => Math.hypot(cx - z.x, cz - z.z) < z.r)) continue;
      if (this.estate?.noBuild.some((p) => pointInPoly(cx, cz, p))) continue;
      const T = tileAt(cx, cz);
      const r = hash2(cx, cz);
      let h = b.h;
      if (!h) h = area < 500 ? 6 + r * 4 : area < 3000 ? 9 + r * 8 : 13 + r * 10;
      const dcp = Math.hypot(cx - CP.x, cz - CP.z);
      if (dcp < 118) continue;   // Central Park (Palika Bazaar / metro are underground)
      const isCP = dcp > 128 && dcp < 350 && area > 150;
      if (isCP) h = 13.5 + r * 1.5;
      const ci = isCP ? 6 : area < 500 ? Math.floor(r * 4) : Math.floor(r * 6);
      const out = T.walls[ci];
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], c = pts[(i + 1) % pts.length];
        const ex = c[0] - a[0], ez = c[1] - a[1];
        const el = Math.hypot(ex, ez) || 1;
        let nx = ez / el, nz = -ex / el;
        const mx = (a[0] + c[0]) / 2, mz = (a[1] + c[1]) / 2;
        if (pointInPoly(mx + nx * 0.05, mz + nz * 0.05, pts)) { nx = -nx; nz = -nz; }
        triFacing(out, [a[0], 0, a[1]], [c[0], 0, c[1]], [c[0], h, c[1]], nx, 0, nz);
        triFacing(out, [a[0], 0, a[1]], [c[0], h, c[1]], [a[0], h, a[1]], nx, 0, nz);
        if (isCP && el > 7 && !this.onRoad(mx + nx * 2.7, mz + nz * 2.7, 0.3)) {
          // colonnade: square white pillars 2.5 m out from the shop fronts, verandah roof, shop boards on its edge
          const ux = ex / el, uz = ez / el, ang = Math.atan2(-ez, ex);
          const bays = Math.max(2, Math.floor(el / 3.6)), bay = el / bays;
          T.details.box(el, 0.45, 2.75, 0xf6f3ec, mx + nx * 1.35, 4.65, mz + nz * 1.35, ang);    // verandah roof slab
          T.details.box(el, 0.3, 0.35, 0xe4e0d6, mx + nx * 2.6, 5.0, mz + nz * 2.6, ang);         // cornice
          for (let j = 0; j <= bays; j++) {
            const px = a[0] + ux * bay * j + nx * 2.5, pz = a[1] + uz * bay * j + nz * 2.5;
            T.details.box(0.55, 4.45, 0.55, 0xf3f0e8, px, 2.2, pz, ang);
            T.details.box(0.75, 0.22, 0.75, 0xe4e0d6, px, 4.35, pz, ang);
            T.details.box(0.75, 0.25, 0.75, 0xd9d4c8, px, 0.12, pz, ang);
            this.addSolid({ kind: 'circle', x: px, z: pz, r: 0.38 });
          }
          // shop fronts (dark glass) under the verandah
          const sy0 = 0.35, sy1 = 3.9, o = 0.05;
          triFacing(T.shops, [a[0] + nx * o, sy0, a[1] + nz * o], [c[0] + nx * o, sy0, c[1] + nz * o], [c[0] + nx * o, sy1, c[1] + nz * o], nx, 0, nz);
          triFacing(T.shops, [a[0] + nx * o, sy0, a[1] + nz * o], [c[0] + nx * o, sy1, c[1] + nz * o], [a[0] + nx * o, sy1, a[1] + nz * o], nx, 0, nz);
          // shop name boards on the verandah edge, one per bay
          for (let j = 0; j < bays; j++) {
            if (hash2(cx + j * 7.1, cz + i * 3.3) < 0.25) continue;
            const t = (j + 0.5) * bay, bx2 = a[0] + ux * t + nx * 2.79, bz2 = a[1] + uz * t + nz * 2.79;
            const name = SHOPS[shopN % SHOPS.length], bg = SHOP_BG[(shopN * 7 + 3) % SHOP_BG.length]; shopN++;
            // the same shop name + colours share one picture (there are only a few dozen different boards)
            const key = name + '|' + bg;
            let at = shopAtlas.find((a) => a.has(key)) ?? shopAtlas[shopAtlas.length - 1]; if (!at.has(key) && at.full) shopAtlas.push(at = new Atlas(512, 112, 4, 24));
            at.add((g, x0, y0, w, hh) => {
              g.fillStyle = bg; g.fillRect(x0, y0, w, hh);
              g.fillStyle = bg === '#ffffff' || bg === '#f2c14e' ? '#1a1a1a' : '#ffffff';
              g.font = 'bold 52px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
              g.fillText(name, x0 + w / 2, y0 + hh / 2 + 2, w - 24); g.textAlign = 'start';
            }, bx2, 4.45, bz2, nx, nz, bay * 0.86, 0.62, key);
          }
          // upper floors: tall white-framed windows
          for (let j = 0; j < bays; j++) {
            const t = (j + 0.5) / bays, wx = a[0] + ex * t + nx * 0.06, wz = a[1] + ez * t + nz * 0.06, ww = Math.min(0.75, bay * 0.22);
            for (const y0 of [6.4, 9.9]) {
              const y1 = y0 + 2.2;
              const p0 = [wx - ux * ww, y0, wz - uz * ww], p1 = [wx + ux * ww, y0, wz + uz * ww], p2 = [wx + ux * ww, y1, wz + uz * ww], p3 = [wx - ux * ww, y1, wz - uz * ww];
              triFacing(T.wins, p0, p1, p2, nx, 0, nz); triFacing(T.wins, p0, p2, p3, nx, 0, nz);
              T.details.box(ww * 2 + 0.3, 0.14, 0.12, 0xffffff, wx, y0 - 0.07, wz, ang);
              T.details.box(ww * 2 + 0.3, 0.14, 0.12, 0xffffff, wx, y1 + 0.07, wz, ang);
            }
          }
          T.details.box(el * 0.98, 0.7, 0.3, 0xf6f3ec, mx, h + 0.35, mz, ang);   // parapet
        } else if (el > 5) {
          const edgeAngle = Math.atan2(-ez, ex);   // box length (local x) along the wall edge
          T.details.box(el * 0.92, 0.42, 0.18, 0xb7ad9c, mx, h + 0.21, mz, edgeAngle);
          const count = Math.min(7, Math.max(1, Math.floor(el / 5)));
          const ww = Math.min(2.2, el / count * 0.58) / 2, ux = ex / el, uz = ez / el;
          for (let j = 0; j < count; j++) {
            const t = (j + 0.5) / count;
            const wx = a[0] + ex * t + nx * 0.06, wz = a[1] + ez * t + nz * 0.06;
            for (let floor = 3; floor < h - 1.5; floor += 3.2) {
              const y0 = floor - 0.72, y1 = floor + 0.72;
              const p0 = [wx - ux * ww, y0, wz - uz * ww], p1 = [wx + ux * ww, y0, wz + uz * ww];
              const p2 = [wx + ux * ww, y1, wz + uz * ww], p3 = [wx - ux * ww, y1, wz - uz * ww];
              triFacing(T.wins, p0, p1, p2, nx, 0, nz);
              triFacing(T.wins, p0, p2, p3, nx, 0, nz);
            }
          }
        }
      }
      fillPoly(T.roofs, pts, h);
      this.addSolid({ kind: 'poly', pts, ...bbox(pts), top: h + 0.4 });
    }
    const wallMat = triMat({ tex: 'plaster', scale: 0.22, vertexColors: true, roughness: 0.9, boost: 1.5 });
    // glass reflects the sky (scene environment map)
    const glassMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.08, metalness: 0.75, envMapIntensity: 1.2, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    for (const T of tiles.values()) {
      const bd = new Builder();
      T.walls.forEach((w, i) => { if (w.length) bd.tris(w, palette[i]); });
      if (T.roofs.length) bd.tris(T.roofs, 0x8f8e8a);
      bd.parts.push(...T.details.parts);
      const mesh = bd.mesh(wallMat);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      mesh.geometry.computeBoundingSphere();
      const c = mesh.geometry.boundingSphere!.center;
      this.culled.push({ obj: mesh, x: c.x, z: c.z, r: 1500 });
      if (T.wins.length || T.shops.length) {
        const wb = new Builder();
        if (T.wins.length) wb.tris(T.wins, 0x8fa6b5);
        if (T.shops.length) wb.tris(T.shops, 0x4a4038);
        const wm = wb.mesh(glassMat);
        this.group.add(wm);
        this.culled.push({ obj: wm, x: c.x, z: c.z, r: 600 });
      }
    }
    for (const at of shopAtlas) {
      const m = at.mesh();
      if (!m) continue;
      (m.material as THREE.MeshStandardMaterial).emissiveIntensity = 0.25;
      this.group.add(m);
      this.culled.push({ obj: m, x: CP.x, z: CP.z, r: 1100 });
    }
  }

  private buildGraph() {
    const count = new Map<string, number>();
    const key = (p: P2) => `${p[0]},${p[1]}`;
    // the driving network's own copy of the roads (the drawn ones stay as they are)
    const drive = this.map.roads.filter((r) => r.d).map((r) => ({ ...r, p: r.p.map((q) => [q[0], q[1]] as P2) }));
    // a road that ends just short of another (the map data stops a few metres before the junction, often at a
    // roundabout or a dual carriageway) is joined to it: its end runs on to the nearest point of the other road,
    // which gets a point there. Only where the paved surfaces (nearly) touch.
    {
      const shared = new Map<string, number>();
      for (const r of drive) for (const q of r.p) shared.set(key(q), (shared.get(key(q)) || 0) + 1);
      for (const r of drive) {
        for (const end of [0, 1]) {
          const pe = end ? r.p[r.p.length - 1] : r.p[0];
          if ((shared.get(key(pe)) || 0) > 1) continue;
          let best: { o: typeof r; i: number; q: P2; d: number } | null = null;
          for (const o of drive) {
            if (o === r) continue;
            for (let i = 1; i < o.p.length; i++) {
              const A = o.p[i - 1], B = o.p[i], bx = B[0] - A[0], bz = B[1] - A[1], l2 = bx * bx + bz * bz || 1;
              const t = Math.max(0, Math.min(1, ((pe[0] - A[0]) * bx + (pe[1] - A[1]) * bz) / l2));
              const q: P2 = [A[0] + bx * t, A[1] + bz * t], d = Math.hypot(q[0] - pe[0], q[1] - pe[1]);
              if (d < 15 && d - o.w / 2 - r.w / 2 < 2.5 && (!best || d < best.d)) best = { o, i, q, d };
            }
          }
          if (!best || best.d < 0.05) continue;
          const { o, i } = best;
          let q = best.q;
          const near = o.p.find((v) => Math.hypot(v[0] - q[0], v[1] - q[1]) < 2);
          if (near) q = near; else { q = [Math.round(q[0] * 100) / 100, Math.round(q[1] * 100) / 100]; o.p.splice(i, 0, q); }
          if (end) r.p.push(q); else r.p.unshift(q);
          shared.set(key(q), (shared.get(key(q)) || 0) + 2);
        }
      }
    }
    for (const r of drive) {
      const seen = new Set<string>();
      r.p.forEach((p, i) => {
        const k = key(p);
        if (seen.has(k)) return;
        seen.add(k);
        count.set(k, (count.get(k) || 0) + (i === 0 || i === r.p.length - 1 ? 2 : 1));
      });
    }
    const nodeIds = new Map<string, number>();
    const node = (p: P2) => {
      const k = key(p);
      let id = nodeIds.get(k);
      if (id === undefined) {
        id = this.nodes.length;
        nodeIds.set(k, id);
        this.nodes.push({ id, x: p[0], z: p[1], out: [] });
      }
      return id;
    };
    for (const r of drive) {
      let start = 0;
      for (let i = 1; i < r.p.length; i++) {
        const split = i === r.p.length - 1 || (count.get(key(r.p[i])) || 0) > 1;
        if (!split) continue;
        const pts = r.p.slice(start, i + 1);
        start = i;
        const cum = cumulative(pts);
        const len = cum[cum.length - 1];
        if (len < 0.5) continue;
        const e: GEdge = {
          id: this.edges.length, a: node(pts[0]), b: node(pts[pts.length - 1]), pts, cum, len, w: r.w,
          oneway: !!r.o, name: r.n, bridge: !!r.b, major: MAJOR.has(r.k),
        };
        this.edges.push(e);
        this.nodes[e.a].out.push({ edge: e, forward: true });
        if (!e.oneway) this.nodes[e.b].out.push({ edge: e, forward: false });
      }
    }
  }

  private buildTrees(maxTrees: number) {
    const rnd = mulberry32(77);
    const spots: P2[] = [];
    const tryAdd = (x: number, z: number) => {
      if (spots.length >= maxTrees) return;
      if (this.onRoad(x, z, 1.8)) return;
      if (this.solidAt(x, z, 1.5)) return;
      if (this.zones.some((zz) => Math.hypot(x - zz.x, z - zz.z) < zz.r * 0.8)) return;
      if (this.estate?.noTrees.some((p) => pointInPoly(x, z, p))) return;
      spots.push([x, z]);
    };
    // avenue trees along roads (Lutyens Delhi is famous for them)
    for (const r of this.map.roads) {
      if (!r.d || r.b || r.w < 6) continue;
      const cum = cumulative(r.p);
      const L = cum[cum.length - 1];
      const s = { x: 0, z: 0, dx: 1, dz: 0 };
      const step = r.w >= 12 ? 16 : 20;
      for (let d = 6; d < L - 6; d += step) {
        sampleAt(r.p, cum, d, s);
        const off = r.w / 2 + 4 + rnd() * 2;
        tryAdd(s.x - s.dz * off, s.z + s.dx * off);
        tryAdd(s.x + s.dz * off, s.z - s.dx * off);
      }
    }
    // park trees
    for (const p of this.map.parks) {
      const b = bbox(p);
      const area = Math.abs(polyArea(p));
      const n = Math.min(400, Math.floor(area / 900));
      for (let i = 0; i < n; i++) {
        const x = b.minx + rnd() * (b.maxx - b.minx), z = b.minz + rnd() * (b.maxz - b.minz);
        if (pointInPoly(x, z, p)) tryAdd(x, z);
      }
    }
    if (this.estate) for (const t of this.estate.treeSpots) spots.push([t[0], t[1]]);   // planted by the estate itself
    const trunkGeo = new THREE.CylinderGeometry(0.17, 0.3, 3.6, 6);
    trunkGeo.translate(0, 1.8, 0);
    const crownGeo = crownGeometry();
    // trees are split into 300 m tiles so off-screen tiles are culled (big frame-rate win)
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5e4630, roughness: 0.95 });
    const crownMat = new THREE.MeshStandardMaterial({ roughness: 0.9, vertexColors: true });
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), pos = new THREE.Vector3();
    const greens = [0x4d6e33, 0x5b7a3a, 0x42622c, 0x66843f, 0x506f35, 0x6b7f3c];
    const col = new THREE.Color();
    const tiles = new Map<string, [number, number][]>();
    for (const sp of spots) {
      const key = `${Math.floor(sp[0] / 300)},${Math.floor(sp[1] / 300)}`;
      let arr = tiles.get(key); if (!arr) tiles.set(key, arr = []);
      arr.push(sp);
    }
    for (const list of tiles.values()) {
      const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, list.length);
      const crowns = new THREE.InstancedMesh(crownGeo, crownMat, list.length);
      list.forEach(([x, z], i) => {
        const s = 0.8 + hash2(x, z) * 0.7, sy = 0.9 + hash2(x + 1, z) * 0.4, rot = hash2(z, x) * 6.28;
        q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rot);
        m.compose(pos.set(x, 0, z), q, sc.set(s, s * sy, s));
        trunks.setMatrixAt(i, m);
        crowns.setMatrixAt(i, m);
        const ref: TreeRef = { x, z, s, sy, rot, trunks, crowns, i, m: m.clone() };
        const gk = `${Math.floor(x / this.treeCell)},${Math.floor(z / this.treeCell)}`;
        let gl = this.treeGrid.get(gk); if (!gl) this.treeGrid.set(gk, gl = []); gl.push(ref);
        crowns.setColorAt(i, col.set(greens[Math.floor(hash2(x, z + 3) * greens.length)]));
        const solid: Solid = { kind: 'circle', x, z, r: 0.45 * s, mat: 'wood' };
        this.addSolid(solid);
        ref.solid = solid;
      });
      trunks.computeBoundingSphere(); crowns.computeBoundingSphere();
      crowns.castShadow = false;   // far stylised trees: the realistic near trees throw the shadows
      this.group.add(trunks, crowns);
      const c = crowns.boundingSphere!.center;
      this.culled.push({ obj: trunks, x: c.x, z: c.z, r: 700 }, { obj: crowns, x: c.x, z: c.z, r: 1000 });
    }
    this.treeCount = spots.length;
  }
  treeCount = 0;
  /** every tree, bucketed in 80 m cells (the realistic near-tree swap looks them up) */
  treeGrid = new Map<string, TreeRef[]>();
  readonly treeCell = 80;
  /** Take out the trees within w metres of the segment a-b (keeps a view clear, e.g. to the flag). */
  clearTrees(ax: number, az: number, bx: number, bz: number, w: number) {
    const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1;
    const gone = new Set<object>(), zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (const [k, list] of this.treeGrid) {
      const keep = list.filter((t) => {
        const u = Math.max(0, Math.min(1, ((t.x - ax) * dx + (t.z - az) * dz) / L2));
        if (Math.hypot(ax + dx * u - t.x, az + dz * u - t.z) >= w) return true;
        t.trunks.setMatrixAt(t.i, zero); t.crowns.setMatrixAt(t.i, zero);
        t.trunks.instanceMatrix.needsUpdate = t.crowns.instanceMatrix.needsUpdate = true;
        t.m.copy(zero);
        if (t.solid) gone.add(t.solid);
        return false;
      });
      this.treeGrid.set(k, keep);
    }
    if (gone.size) for (const [k, c] of this.solids.cells) this.solids.cells.set(k, c.filter((s) => !gone.has(s)));
  }

  private buildMinimap() {
    const { minx, maxx, minz, maxz } = this.bounds;
    const s = this.mmScale;
    const W = Math.ceil((maxx - minx) / s) + 40, H = Math.ceil((maxz - minz) / s) + 40;
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d')!;
    const tx = (x: number) => (x - minx) / s + 20, tz = (z: number) => (z - minz) / s + 20;
    g.fillStyle = '#3b4245'; g.fillRect(0, 0, W, H);
    const poly = (pts: P2[], fill: string) => {
      g.beginPath();
      pts.forEach((p, i) => (i ? g.lineTo(tx(p[0]), tz(p[1])) : g.moveTo(tx(p[0]), tz(p[1]))));
      g.closePath(); g.fillStyle = fill; g.fill();
    };
    if (this.estate) poly(this.estate.fenceLine, '#47703f');
    this.map.parks.forEach((p) => poly(p, '#41693f'));
    this.map.water.forEach((p) => poly(p, '#2f6f9a'));
    this.map.buildings.forEach((b) => poly(b.p, '#566064'));
    if (this.estate) this.estate.outlines.forEach((p) => poly(p, '#8a7a66'));
    g.lineCap = 'round'; g.lineJoin = 'round';
    for (const pass of [0, 1]) for (const r of this.map.roads) {
      g.beginPath();
      r.p.forEach((p, i) => (i ? g.lineTo(tx(p[0]), tz(p[1])) : g.moveTo(tx(p[0]), tz(p[1]))));
      g.strokeStyle = pass === 0 ? '#202426' : r.b ? '#f0a030' : r.d ? (MAJOR.has(r.k) ? '#e8ecee' : '#bfc6c9') : '#9aa2a6';   // flyovers in orange
      g.lineWidth = Math.max(1, r.w / s) + (pass === 0 ? 1.5 : 0);
      g.stroke();
    }
    for (const z of this.zones) {
      g.fillStyle = '#ffffff';
      g.beginPath(); g.arc(tx(z.x), tz(z.z), Math.max(3, z.r / s * 0.5), 0, Math.PI * 2); g.fill();
    }
    this.minimap = c;
    this.mmOrigin = { x: minx - 20 * s, z: minz - 20 * s };
  }
  mmOrigin = { x: 0, z: 0 };

  /* ---------------- queries ---------------- */

  private _segs: RoadSeg[] = [];
  private _solids: Solid[] = [];

  nearestRoad(x: number, z: number, maxDist = 60) {
    let best: { seg: RoadSeg; dist: number; x: number; z: number; t: number } | null = null;
    for (const seg of this.roadGrid.query(x, z, maxDist, this._segs)) {
      const c = closestOnSeg(x, z, seg.ax, seg.az, seg.bx, seg.bz);
      const d = Math.hypot(x - c.x, z - c.z) - seg.hw;
      if (d < maxDist && (!best || d < best.dist)) best = { seg, dist: d, x: c.x, z: c.z, t: c.t };
    }
    return best;
  }
  roadNear(x: number, z: number, r: number): boolean { return this.onRoad(x, z, r); }
  onRoad(x: number, z: number, margin = 0): boolean {
    for (const seg of this.roadGrid.query(x, z, 30, this._segs)) {
      const c = closestOnSeg(x, z, seg.ax, seg.az, seg.bx, seg.bz);
      if (Math.hypot(x - c.x, z - c.z) < seg.hw + margin) return true;
    }
    return false;
  }
  placeName(x: number, z: number): string {
    let best = '', bd = 45;
    for (const seg of this.roadGrid.query(x, z, 45, this._segs)) {
      if (!seg.road.n) continue;
      const c = closestOnSeg(x, z, seg.ax, seg.az, seg.bx, seg.bz);
      const d = Math.hypot(x - c.x, z - c.z) - seg.hw;
      if (d < bd) { bd = d; best = seg.road.n; }
    }
    for (const zn of this.zones) if (Math.hypot(x - zn.x, z - zn.z) < zn.r + 40) return zn.name;
    return best;
  }
  solidAt(x: number, z: number, r: number): boolean {
    for (const s of this.solids.query(x, z, r + 1, this._solids)) {
      if (s.kind === 'circle') { if (Math.hypot(x - s.x, z - s.z) < s.r + r) return true; }
      else if (x > s.minx - r && x < s.maxx + r && z > s.minz - r && z < s.maxz + r) {
        if (pointInPoly(x, z, s.pts)) return true;
        for (let i = 0; i < s.pts.length; i++) {
          const a = s.pts[i], b = s.pts[(i + 1) % s.pts.length];
          const c = closestOnSeg(x, z, a[0], a[1], b[0], b[1]);
          if (Math.hypot(x - c.x, z - c.z) < r) return true;
        }
      }
    }
    return false;
  }
  /** The solid at (x, z) (within r), or null: what a bullet hit (its shape gives the surface normal, `mat` the material). */
  solidHere(x: number, z: number, r: number): Solid | null {
    for (const s of this.solids.query(x, z, r + 1, this._solids)) {
      if (s.kind === 'circle') { if (Math.hypot(x - s.x, z - s.z) < s.r + r) return s; }
      else if (x > s.minx - r && x < s.maxx + r && z > s.minz - r && z < s.maxz + r && pointInPoly(x, z, s.pts)) return s;
    }
    return null;
  }
  /** A spot within maxR of (x, z) where something solid (a tree trunk, a pillar, a building corner, or one of
      `extra`: parked cars) stands between it and a shooter at (sx, sz). Nearest wins; never towards the shooter. */
  coverSpot(x: number, z: number, sx: number, sz: number, maxR = 12, extra: { x: number; z: number; r: number }[] = []) {
    const objs: { x: number; z: number; r: number }[] = [...extra];
    for (const s of this.solids.query(x, z, maxR, [])) {
      if (s.kind === 'circle') { if (s.r >= 0.15) objs.push({ x: s.x, z: s.z, r: s.r }); }
      else for (const q of s.pts) if (Math.abs(q[0] - x) < maxR && Math.abs(q[1] - z) < maxR) objs.push({ x: q[0], z: q[1], r: 0.2 });
    }
    let best: { x: number; z: number } | null = null, bc = Infinity;
    for (const o of objs) {
      let dx = o.x - sx, dz = o.z - sz; const l = Math.hypot(dx, dz);
      if (l < 6) continue;
      dx /= l; dz /= l;
      for (const side of [0, 0.45, -0.45]) {
        const back = o.r + (o.r > 0.6 ? 0.7 : 0.5);
        const px = o.x + dx * back - dz * side * Math.min(1, o.r + 0.3), pz = o.z + dz * back + dx * side * Math.min(1, o.r + 0.3);
        const d = Math.hypot(px - x, pz - z);
        if (d > maxR || this.solidAt(px, pz, 0.28)) continue;
        // still shielded: the line back to the shooter runs into the object
        const ex = px - dx * (back + 0.05) - o.x, ez = pz - dz * (back + 0.05) - o.z;
        if (Math.hypot(ex, ez) > o.r + 0.12) continue;
        const toward = Math.max(0, (px - x) * -dx + (pz - z) * -dz);
        const c = d + toward * 2.5 + Math.abs(side);
        if (c < bc) { bc = c; best = { x: px, z: pz }; }
      }
    }
    return best;
  }
  /** Inside a building footprint (camera collision). With a height, low walls / fences under it don't count. */
  wallAt(x: number, z: number, y = 0): boolean {
    for (const s of this.solids.query(x, z, 1, this._solids)) {
      if (s.kind === 'poly' && x > s.minx && x < s.maxx && z > s.minz && z < s.maxz && y < topOf(s) + 0.3 && pointInPoly(x, z, s.pts)) return true;
    }
    return false;
  }
  /** Height of the ceiling over (x, z) inside a building, or Infinity in the open. */
  ceilingAt(x: number, z: number): number {
    for (const c of this.ceilings) if (x > c.minx && x < c.maxx && z > c.minz && z < c.maxz && pointInPoly(x, z, c.pts)) return c.y;
    return Infinity;
  }
  inWater(x: number, z: number): boolean {
    for (const w of this.waterPolys) if (x > w.minx && x < w.maxx && z > w.minz && z < w.maxz && pointInPoly(x, z, w.pts)) return true;
    return false;
  }

  /** Push a circle out of solids. Returns the push normal when it hit something. */
  resolveCircle(p: { x: number; z: number }, r: number, y = 0): { hit: boolean; nx: number; nz: number } {
    let hit = false, nx = 0, nz = 0;
    if (y > 2.5) return { hit, nx, nz }; // up on a flyover deck
    for (let iter = 0; iter < 2; iter++) {
      for (const s of this.solids.query(p.x, p.z, r + 2, this._solids)) {
        if (s.kind === 'circle') {
          const dx = p.x - s.x, dz = p.z - s.z, d = Math.hypot(dx, dz), min = s.r + r;
          if (d < min && d > 1e-6) {
            p.x = s.x + (dx / d) * min; p.z = s.z + (dz / d) * min;
            hit = true; nx = dx / d; nz = dz / d;
          }
          continue;
        }
        if (p.x < s.minx - r || p.x > s.maxx + r || p.z < s.minz - r || p.z > s.maxz + r) continue;
        if (s.ramp && y > (s.top ?? 0) - 0.4) continue;   // up on the ramp deck, not beside its wall
        const inside = pointInPoly(p.x, p.z, s.pts);
        let bx = 0, bz = 0, bd = Infinity;
        for (let i = 0; i < s.pts.length; i++) {
          const a = s.pts[i], b = s.pts[(i + 1) % s.pts.length];
          const c = closestOnSeg(p.x, p.z, a[0], a[1], b[0], b[1]);
          const d = Math.hypot(p.x - c.x, p.z - c.z);
          if (d < bd) { bd = d; bx = c.x; bz = c.z; }
        }
        if (!inside && bd >= r) continue;
        let dx = p.x - bx, dz = p.z - bz;
        const d = Math.hypot(dx, dz) || 1e-6;
        dx /= d; dz /= d;
        if (inside) { dx = -dx; dz = -dz; }
        p.x = bx + dx * r; p.z = bz + dz * r;
        hit = true; nx = dx; nz = dz;
      }
    }
    return { hit, nx, nz };
  }

  /**
   * Solid contacts of a vehicle's box (centre cx,cz; forward fx,fz; half length hl, half width hw): for every solid it
   * touches, the deepest contact: push direction for the box (nx, nz), depth, and the contact point. Unlike a chain of
   * circles this has real corners, so poles, trees and walls can't slip into the car's corners.
   */
  boxContacts(cx: number, cz: number, fx: number, fz: number, hl: number, hw: number, y = 0, mvx = 0, mvz = 0): { nx: number; nz: number; pen: number; px: number; pz: number }[] {
    // moving: a push that would shove the car on through a thin wall (fence, parapet) is the wrong way out
    const mv = Math.hypot(mvx, mvz), ux = mv > 0.5 ? mvx / mv : 0, uz = mv > 0.5 ? mvz / mv : 0;
    const out: { nx: number; nz: number; pen: number; px: number; pz: number }[] = [];
    if (y > 2.5) return out;   // up on a flyover deck
    const sx = -fz, sz = fx;   // the car's right-hand side axis
    const toW = (a: number, b: number) => ({ x: a * fx + b * sx, z: a * fz + b * sz });
    const R = Math.hypot(hl, hw);
    // test points round the box outline: corners and along every side (about every 0.6 m)
    const pts: { a: number; b: number }[] = [];
    const nA = Math.max(2, Math.ceil((2 * hl) / 0.6)), nB = Math.max(2, Math.ceil((2 * hw) / 0.6));
    for (let i = 0; i <= nA; i++) { const a = -hl + (2 * hl * i) / nA; pts.push({ a, b: -hw }, { a, b: hw }); }
    for (let j = 1; j < nB; j++) { const b = -hw + (2 * hw * j) / nB; pts.push({ a: -hl, b }, { a: hl, b }); }
    for (const s of this.solids.query(cx, cz, R + 2, this._solids)) {
      let best: { nx: number; nz: number; pen: number; px: number; pz: number } | null = null;
      if (s.kind === 'circle') {
        const ox = s.x - cx, oz = s.z - cz;
        if (ox * ox + oz * oz > (R + s.r) * (R + s.r)) continue;
        const la = ox * fx + oz * fz, lb = ox * sx + oz * sz;
        const qa = clamp(la, -hl, hl), qb = clamp(lb, -hw, hw);
        const da = la - qa, db = lb - qb, d = Math.hypot(da, db);
        if (d >= s.r) continue;
        let na: number, nb: number, pen: number;
        if (d > 1e-6) { na = -da / d; nb = -db / d; pen = s.r - d; }
        else if (hl - Math.abs(la) < hw - Math.abs(lb)) { na = -Math.sign(la) || -1; nb = 0; pen = hl - Math.abs(la) + s.r; }
        else { na = 0; nb = -Math.sign(lb) || -1; pen = hw - Math.abs(lb) + s.r; }
        const n = toW(na, nb), c = toW(qa, qb);
        best = { nx: n.x, nz: n.z, pen, px: cx + c.x, pz: cz + c.z };
      } else {
        if (cx < s.minx - R || cx > s.maxx + R || cz < s.minz - R || cz > s.maxz + R) continue;
        if (s.ramp && y > (s.top ?? 0) - 0.4) continue;   // driving up the ramp deck, not into its side
        // the car's outline points inside the solid: pushed back out through the nearest wall. The contact point is
        // the middle of all the points pushed out the same way (a square hit on a wall is a hit on the whole bumper,
        // not on one corner, so it doesn't spin the car)
        let sx2 = 0, sz2 = 0, sn2 = 0;
        const hits: { x: number; z: number; nx: number; nz: number }[] = [];
        for (const p of pts) {
          const w = toW(p.a, p.b), x = cx + w.x, z = cz + w.z;
          if (x < s.minx || x > s.maxx || z < s.minz || z > s.maxz || !pointInPoly(x, z, s.pts)) continue;
          let bx = 0, bz = 0, bd = Infinity, bs = Infinity;
          for (let i = 0; i < s.pts.length; i++) {
            const A = s.pts[i], B = s.pts[(i + 1) % s.pts.length];
            const q = closestOnSeg(x, z, A[0], A[1], B[0], B[1]);
            const d = Math.hypot(x - q.x, z - q.z);
            // score: distance, plus a penalty for pushing the car further the way it is going
            const along = d > 1e-6 ? ((q.x - x) * ux + (q.z - z) * uz) / d : 0;
            const sc = d + (along > 0.3 ? 1.5 : 0);
            if (sc < bs) { bs = sc; bd = d; bx = q.x; bz = q.z; }
          }
          if (bd > 1e-6) {
            hits.push({ x, z, nx: (bx - x) / bd, nz: (bz - z) / bd });
            if (!best || bd > best.pen) best = { nx: (bx - x) / bd, nz: (bz - z) / bd, pen: bd, px: x, pz: z };
          }
        }
        if (best && hits.length > 1) {
          for (const q of hits) if (q.nx * best.nx + q.nz * best.nz > 0.9) { sx2 += q.x; sz2 += q.z; sn2++; }
          if (sn2 > 1) { best.px = sx2 / sn2; best.pz = sz2 / sn2; }
        }
        // a corner of the solid poking into the car (e.g. a wall end): car pushed off it the shortest way
        for (const P of s.pts) {
          const ox = P[0] - cx, oz = P[1] - cz;
          const la = ox * fx + oz * fz, lb = ox * sx + oz * sz;
          if (Math.abs(la) >= hl || Math.abs(lb) >= hw) continue;
          const pa = hl - Math.abs(la), pb = hw - Math.abs(lb);
          const n = pa < pb ? toW(-Math.sign(la) || -1, 0) : toW(0, -Math.sign(lb) || -1), pen = Math.min(pa, pb);
          if (!best || pen > best.pen) best = { nx: n.x, nz: n.z, pen, px: P[0], pz: P[1] };
        }
      }
      if (best) out.push(best);
    }
    return out;
  }

  /** A roof under (x, z) that something at height y can stand on (helicopter landing), or -Infinity. */
  roofAt(x: number, z: number, y: number): number {
    let best = -Infinity;
    for (const s of this.solids.query(x, z, 0.5, this._solids)) {
      if (s.kind !== 'poly' || x < s.minx || x > s.maxx || z < s.minz || z > s.maxz || !pointInPoly(x, z, s.pts)) continue;
      const t = topOf(s);
      if (t <= y + 1.2 && t > best) best = t;
    }
    // the Parliament roofs (the walls alone are solid; this is the lid)
    if (this.estate) for (const r of this.estate.roofs) {
      if (r.y > y + 1.2 || r.y <= best || x < r.minx || x > r.maxx || z < r.minz || z > r.maxz || !pointInPoly(x, z, r.pts)) continue;
      if (r.holes.some((h) => pointInPoly(x, z, h))) continue;
      best = r.y;
    }
    return best;
  }
  /** Like resolveCircle, for something in the air at height y: only solids taller than y block it. */
  resolveCircleAt(p: { x: number; z: number }, r: number, y: number): { hit: boolean; nx: number; nz: number } {
    let hit = false, nx = 0, nz = 0;
    for (const s of this.solids.query(p.x, p.z, r + 2, this._solids)) {
      if (topOf(s) <= y) continue;
      if (s.kind === 'circle') {
        const dx = p.x - s.x, dz = p.z - s.z, d = Math.hypot(dx, dz), min = s.r + r;
        if (d < min && d > 1e-6) { p.x = s.x + (dx / d) * min; p.z = s.z + (dz / d) * min; hit = true; nx = dx / d; nz = dz / d; }
        continue;
      }
      if (p.x < s.minx - r || p.x > s.maxx + r || p.z < s.minz - r || p.z > s.maxz + r) continue;
      const inside = pointInPoly(p.x, p.z, s.pts);
      let bx = 0, bz = 0, bd = Infinity;
      for (let i = 0; i < s.pts.length; i++) {
        const a = s.pts[i], b = s.pts[(i + 1) % s.pts.length];
        const c = closestOnSeg(p.x, p.z, a[0], a[1], b[0], b[1]);
        const d = Math.hypot(p.x - c.x, p.z - c.z);
        if (d < bd) { bd = d; bx = c.x; bz = c.z; }
      }
      if (!inside && bd >= r) continue;
      let dx = p.x - bx, dz = p.z - bz;
      const d = Math.hypot(dx, dz) || 1e-6;
      dx /= d; dz /= d;
      if (inside) { dx = -dx; dz = -dz; }
      p.x = bx + dx * r; p.z = bz + dz * r;
      hit = true; nx = dx; nz = dz;
    }
    return { hit, nx, nz };
  }
  /** Any solid taller than y within r of (x, z)? */
  solidAtTop(x: number, z: number, r: number, y: number): boolean {
    for (const s of this.solids.query(x, z, r + 1, this._solids)) {
      if (topOf(s) <= y) continue;
      if (s.kind === 'circle') { if (Math.hypot(x - s.x, z - s.z) < s.r + r) return true; continue; }
      if (x < s.minx - r || x > s.maxx + r || z < s.minz - r || z > s.maxz + r) continue;
      if (pointInPoly(x, z, s.pts)) return true;
      for (let i = 0; i < s.pts.length; i++) {
        const a = s.pts[i], b = s.pts[(i + 1) % s.pts.length];
        const c = closestOnSeg(x, z, a[0], a[1], b[0], b[1]);
        if (Math.hypot(x - c.x, z - c.z) < r) return true;
      }
    }
    return false;
  }

  /**
   * Flyover side walls: something of radius r on a deck at height y is kept inside the parapets.
   * Returns the inward push (normal points back onto the deck) or null when it is clear / not on a deck.
   */
  bridgeWall(x: number, z: number, y: number, r: number): { nx: number; nz: number; pen: number } | null {
    if (y < 0.6) return null;   // ground level: the ramp foot runs into the road, no wall there
    let bestOver = Infinity, cx = 0, cz = 0;
    for (const b of this.bridges) {
      if (x < b.minx - 3 || x > b.maxx + 3 || z < b.minz - 3 || z > b.maxz + 3) continue;
      for (let i = 1; i < b.pts.length; i++) {
        const a = b.pts[i - 1], c = b.pts[i];
        const cc = closestOnSeg(x, z, a[0], a[1], c[0], c[1]);
        const d = Math.hypot(x - cc.x, z - cc.z);
        if (d > b.hw + 3) continue;
        const deck = this.deckY(b, b.cum[i - 1] + cc.t * (b.cum[i] - b.cum[i - 1]));
        if (Math.abs(deck - y) > 1.2 || deck < 0.6) continue;   // a different level (road above / below)
        const over = d - (b.hw - 0.4 - r);   // how far past the inner face of the crash barrier (base at hw - 0.45)
        if (over < bestOver) { bestOver = over; cx = cc.x; cz = cc.z; }
      }
    }
    if (bestOver === Infinity || bestOver <= 0) return null;
    const dx = cx - x, dz = cz - z, d = Math.hypot(dx, dz) || 1;
    return { nx: dx / d, nz: dz / d, pen: bestOver };
  }

  /** What the tyres are on: road / flyover deck, paved footpath, or grass and dirt. */
  surfaceAt(x: number, z: number, y: number): 'road' | 'path' | 'grass' {
    if (y > 0.6) return 'road';   // flyover deck
    let best = Infinity;
    for (const seg of this.roadGrid.query(x, z, 12, this._segs)) {
      const c = closestOnSeg(x, z, seg.ax, seg.az, seg.bx, seg.bz);
      const d = Math.hypot(x - c.x, z - c.z) - seg.hw;
      if (d < 0 && seg.road.d) return 'road';
      if (d < best) best = d;   // pedestrian streets count as paving
    }
    return best < 3.2 ? 'path' : 'grass';
  }

  /**
   * The surface under (x, z) at ground level, from the same shapes that are drawn: carriageway (ROAD_Y), raised
   * footpath / median (PATH_Y, kerb 15 cm), Parliament hall floors, paved walks, or bare ground / lawn.
   */
  groundAt(x: number, z: number): number {
    let paved = false;
    for (const seg of this.roadGrid.query(x, z, 0, this._hsegs)) {
      if (seg.road.b) continue;
      const c = closestOnSeg(x, z, seg.ax, seg.az, seg.bx, seg.bz);
      if (Math.hypot(x - c.x, z - c.z) >= seg.hw) continue;
      if (seg.road.d) return ROAD_Y;
      paved = true;
    }
    for (const q of this.pathGrid.query(x, z, 0, this._quads)) {
      if (x >= q.minx && x <= q.maxx && z >= q.minz && z <= q.maxz && pointInPoly(x, z, q.pts)) return PATH_Y;
    }
    if (paved) return ROAD_Y;
    if (this.ceilings.length && this.ceilingAt(x, z) < Infinity) return FLOOR_Y;
    const e = this.estateFence;
    if (e && x > e.minx && x < e.maxx && z > e.minz && z < e.maxz && pointInPoly(x, z, e.pts)) return ESTATE_Y;
    return GRASS_Y;
  }

  /** Ground height under (x, z): the ground surface, or a flyover deck when the mover was already up there /
      climbing a ramp (a deck far above or below is a different level). */
  heightAt(x: number, z: number, prevY: number): number {
    let out = this.groundAt(x, z);
    for (const b of this.bridges) {
      if (x < b.minx || x > b.maxx || z < b.minz || z > b.maxz) continue;
      const { s, d } = this.bridgeS(b, x, z);
      const y = this.deckY(b, s);
      // at the ramp foot the deck runs into the road (a little margin so wheels don't drop off its edge); higher up
      // the deck ends at its edge: beside the retaining wall you stay on the ground
      if (d < b.hw + (y < 0.6 ? 0.8 : 0.05) && Math.abs(y - prevY) < 1.6 && y > out) out = y;
    }
    return out;
  }

  /** Random spot on a drivable edge between minD and maxD from (x, z). */
  private edgeGrid: Grid<GEdge> | null = null;
  private _edgesNear: GEdge[] = [];
  /** Road-graph edges (the roads traffic drives on) passing within about r of (x, z), each once. */
  edgesNear(x: number, z: number, r: number): GEdge[] {
    this.buildEdgeGrid();
    return [...new Set(this.edgeGrid!.query(x, z, r, this._edgesNear))];
  }
  private buildEdgeGrid() {
    if (!this.edgeGrid) {
      this.edgeGrid = new Grid<GEdge>(100);
      for (const e of this.edges) {
        let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
        for (const q of e.pts) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
        this.edgeGrid.insertBox(e, x0, z0, x1, z1);
      }
    }
  }
  randomRoadSpot(x: number, z: number, minD: number, maxD: number, rnd = Math.random, majorBias = 0.5) {
    // only roads in reach are drawn from (the whole city's roads made most tries miss far from the middle)
    const near = this.edgesNear(x, z, maxD);
    if (!near.length) return null;
    for (let tries = 0; tries < 40; tries++) {
      const e = near[Math.floor(rnd() * near.length)];
      const mx = (this.nodes[e.a].x + this.nodes[e.b].x) / 2, mz = (this.nodes[e.a].z + this.nodes[e.b].z) / 2;
      if (Math.abs(mx - x) > maxD + e.len || Math.abs(mz - z) > maxD + e.len) continue;
      if (!e.major && rnd() < majorBias * 0.5) continue;
      const s = rnd() * e.len;
      const p = sampleAt(e.pts, e.cum, s);
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < minD || d > maxD) continue;
      const forward = e.oneway ? true : rnd() < 0.5;
      return { edge: e, s, forward };
    }
    return null;
  }
}

export function bbox(pts: P2[]) {
  let minx = Infinity, minz = Infinity, maxx = -Infinity, maxz = -Infinity;
  for (const p of pts) { minx = Math.min(minx, p[0]); maxx = Math.max(maxx, p[0]); minz = Math.min(minz, p[1]); maxz = Math.max(maxz, p[1]); }
  return { minx, minz, maxx, maxz };
}

/** A leafy tree crown: a clump of overlapping blobs, softly shaded (normals point out of the whole crown)
 *  and darker underneath, so it reads as foliage instead of a faceted ball. ~140 triangles. */
function crownGeometry(): THREE.BufferGeometry {
  const blobs: [number, number, number, number][] = [
    [0, 4.9, 0, 2.0], [1.35, 4.5, 0.45, 1.55], [-1.25, 4.55, -0.35, 1.6], [0.35, 4.35, -1.35, 1.45],
    [-0.45, 4.45, 1.35, 1.5], [0.15, 6.0, 0.2, 1.35], [-0.9, 5.6, -0.9, 1.1],
  ];
  const C = new THREE.Vector3(0, 4.9, 0);
  const pos: number[] = [], nor: number[] = [], col: number[] = [];
  const v = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
  const j = (x: number, y: number, z: number) => {   // same jitter for shared corners -> no cracks
    const h = Math.sin(Math.round(x * 50) * 12.9898 + Math.round(y * 50) * 78.233 + Math.round(z * 50) * 37.719) * 43758.5453;
    return 0.86 + (h - Math.floor(h)) * 0.28;
  };
  for (const [bx, by, bz, r] of blobs) {
    const g = new THREE.IcosahedronGeometry(r, 0);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i);
      const k = j(v.x + bx, v.y + by, v.z + bz);
      v.multiplyScalar(k).add(a.set(bx, by, bz));
      pos.push(v.x, v.y, v.z);
      b.copy(v).sub(a).normalize().lerp(a.copy(v).sub(C).normalize(), 0.6).normalize();
      a.set(bx, by, bz);
      nor.push(b.x, b.y, b.z);
      const t = Math.min(1, Math.max(0, (v.y - 3.0) / 4.0));
      const sh = 0.55 + t * 0.55;                                 // darker underneath
      col.push(sh * 0.95, sh, sh * 0.9);
    }
    g.dispose();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geo.computeBoundingSphere();
  return geo;
}
