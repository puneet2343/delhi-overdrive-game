/** The Parliament estate: the new Parliament House (walk-in), the old circular Parliament (Samvidhan Sadan),
 *  the fenced grounds with lawns, hedges, paths, lamps and gates. Outlines are real, from OpenStreetMap
 *  (public/estate.json, built by tools/build_estate.py). All models are our own. */
import * as THREE from 'three';
import { triMat } from './materials';
import { Builder, P2, closestOnSeg, hash2, mulberry32, pointInPoly, polyArea } from './util';
import type { Solid } from './world';
import type { Zone } from './landmarks';
import { carpetTex, jaliTex, lotusCeiling, marbleTex, muralTex, peacockCeiling, railingTex, starCeiling } from './estateTex';
import { Guardian, guardian, lionCapital, seatedStatue } from './statues';

export interface EstateBuilding { id: number; outer: P2[]; inner: P2[][]; n: string; h: number; lv: number }
export interface EstateData {
  credit: string; fence: P2[]; buildings: EstateBuilding[]; green: P2[][]; fountains: P2[][]; water: P2[][];
  paths: { p: P2[]; k: string; n: string }[]; trees: P2[]; gates: { x: number; z: number; name: string }[];
  statues: { x: number; z: number; name: string; h: number }[];
}
export interface Ceiling { pts: P2[]; y: number; minx: number; maxx: number; minz: number; maxz: number }

// OSM ids of the parts of the new Parliament
const ID = {
  newParl: 12737019, oldParl: 6087635, hall: 1184982372, stambh: 1184982373,
  lokSabha: 1180651668, rajyaSabha: 1180652243, lokLobby: 1184983382, rajyaLobby: 1184983383, hexBlock: 1211576080,
};

const RED = 0xb85f45, BUFF = 0xf4d6a4, CREAM = 0xf5e4c6, DARKRED = 0x8f4433, GLASS = 0x26313a, IRON = 0x1d1f1f;
const WOOD = 0x6b4426, TEAL = 0x2c6e66, MAROON = 0x7a2430, GOLD = 0xc9a24e, HEDGE = 0x3f6b2f, LAWN = 0x6fa860;

/* ------------------------------------------------------------------ geometry helpers */
const cen = (pts: P2[]): P2 => { let x = 0, z = 0; for (const p of pts) { x += p[0]; z += p[1]; } return [x / pts.length, z / pts.length]; };
const bb = (pts: P2[]) => {
  let minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
  for (const p of pts) { minx = Math.min(minx, p[0]); maxx = Math.max(maxx, p[0]); minz = Math.min(minz, p[1]); maxz = Math.max(maxz, p[1]); }
  return { minx, maxx, minz, maxz };
};
const polySolid = (pts: P2[], top?: number): Solid => ({ kind: 'poly', pts, ...bb(pts), ...(top !== undefined ? { top } : {}) });
/** Oriented rectangle (centre, half sizes along u and the normal). */
function rectPts(cx: number, cz: number, ux: number, uz: number, hu: number, hn: number): P2[] {
  const nx = -uz, nz = ux;
  return [[cx - ux * hu - nx * hn, cz - uz * hu - nz * hn], [cx + ux * hu - nx * hn, cz + uz * hu - nz * hn],
    [cx + ux * hu + nx * hn, cz + uz * hu + nz * hn], [cx - ux * hu + nx * hn, cz - uz * hu + nz * hn]];
}
/** Do two convex polygons overlap? (separating axis test) */
function convexOverlap(A: P2[], B: P2[]): boolean {
  for (const P of [A, B]) for (let i = 0; i < P.length; i++) {
    const a = P[i], b = P[(i + 1) % P.length];
    const nx = b[1] - a[1], nz = a[0] - b[0];
    let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
    for (const p of A) { const d = p[0] * nx + p[1] * nz; a0 = Math.min(a0, d); a1 = Math.max(a1, d); }
    for (const p of B) { const d = p[0] * nx + p[1] * nz; b0 = Math.min(b0, d); b1 = Math.max(b1, d); }
    if (a1 <= b0 || b1 <= a0) return false;
  }
  return true;
}
/** Push a triangle, flipped so its normal points along n. */
function triFacing(out: number[], a: number[], b: number[], c: number[], nx: number, ny: number, nz: number) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
  if (cx * nx + cy * ny + cz * nz < 0) out.push(...a, ...c, ...b); else out.push(...a, ...b, ...c);
}
/** Unit normal of edge a->b pointing into the polygon (into = true) or out of it. */
function edgeNormal(pts: P2[], a: P2, b: P2, into: boolean): [number, number] {
  const ex = b[0] - a[0], ez = b[1] - a[1], l = Math.hypot(ex, ez) || 1;
  let nx = ez / l, nz = -ex / l;
  const inside = pointInPoly((a[0] + b[0]) / 2 + nx * 0.05, (a[1] + b[1]) / 2 + nz * 0.05, pts);
  if (inside !== into) { nx = -nx; nz = -nz; }
  return [nx, nz];
}
/** Flat polygon (with holes) as geometry at height y; up = true faces the sky (floors), false faces down (ceilings). */
function flat(outer: P2[], holes: P2[][], y: number, up = true): THREE.BufferGeometry {
  const s = up ? -1 : 1;   // shape y = s*z, then rotate onto the ground
  const shape = new THREE.Shape(outer.map((p) => new THREE.Vector2(p[0], s * p[1])));
  for (const h of holes) shape.holes.push(new THREE.Path(h.map((p) => new THREE.Vector2(p[0], s * p[1]))));
  const g = new THREE.ShapeGeometry(shape);
  g.rotateX(up ? -Math.PI / 2 : Math.PI / 2);
  g.translate(0, y, 0);
  return g;
}
interface Door { x: number; z: number; w: number; h: number }
/** Pieces of edge a->b left after cutting doors out. Returns [s0, s1] along the edge and the gaps. */
function cutEdge(a: P2, b: P2, doors: Door[]) {
  const ex = b[0] - a[0], ez = b[1] - a[1], L = Math.hypot(ex, ez), ux = ex / L, uz = ez / L;
  const gaps: [number, number, number][] = [];
  for (const d of doors) {
    const t = (d.x - a[0]) * ux + (d.z - a[1]) * uz, off = Math.abs((d.x - a[0]) * -uz + (d.z - a[1]) * ux);
    if (off > 1.6 || t < -d.w / 2 || t > L + d.w / 2) continue;
    gaps.push([Math.max(0, t - d.w / 2), Math.min(L, t + d.w / 2), d.h]);
  }
  gaps.sort((p, q) => p[0] - q[0]);
  const pieces: [number, number][] = [];
  let s = 0;
  for (const g of gaps) { if (g[0] > s) pieces.push([s, g[0]]); s = Math.max(s, g[1]); }
  if (s < L) pieces.push([s, L]);
  return { L, ux, uz, pieces, gaps };
}

/* ------------------------------------------------------------------ builders */
class Parts {
  red = new Builder(); buff = new Builder(); glass = new Builder(); plain = new Builder(); dark = new Builder(); roof = new Builder();
  solids: Solid[] = [];
  /** Thick wall boxes centred on the outline, with door gaps (and lintels above the doors). */
  walls(b: Builder, ring: P2[], y0: number, y1: number, th: number, color: number, doors: Door[] = [], collide = true, closed = true) {
    const n = closed ? ring.length : ring.length - 1;
    for (let i = 0; i < n; i++) {
      const a = ring[i], c = ring[(i + 1) % ring.length];
      const { L, ux, uz, pieces, gaps } = cutEdge(a, c, doors);
      if (L < 0.05) continue;
      const ang = Math.atan2(-uz, ux);
      for (const [s0, s1] of pieces) {
        const e0 = s0 === 0 ? -th / 2 : s0, e1 = s1 === L ? s1 + th / 2 : s1;   // close the corners
        const len = e1 - e0, m = (e0 + e1) / 2;
        if (len < 0.05) continue;
        const cx = a[0] + ux * m, cz = a[1] + uz * m;
        b.box(len, y1 - y0, th, color, cx, (y0 + y1) / 2, cz, ang);
        if (collide && y0 < 1.5) this.solids.push(polySolid(rectPts(cx, cz, ux, uz, len / 2, th / 2), y1));
      }
      for (const [g0, g1, h] of gaps) {
        if (h >= y1 || g1 - g0 < 0.05) continue;
        const m = (g0 + g1) / 2, lo = Math.max(h, y0);
        b.box(g1 - g0, y1 - lo, th, color, a[0] + ux * m, (lo + y1) / 2, a[1] + uz * m, ang);
      }
    }
  }
  /** Single-sided facade quads along a ring (no thickness), facing into or out of the polygon, with door holes. */
  facade(out: number[], ring: P2[], y0: number, y1: number, into: boolean, doors: Door[] = []) {
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], c = ring[(i + 1) % ring.length];
      const [nx, nz] = edgeNormal(ring, a, c, into);
      const { ux, uz, pieces, gaps } = cutEdge(a, c, doors);
      const q = (s0: number, s1: number, lo: number, hi: number) => {
        const p0 = [a[0] + ux * s0, lo, a[1] + uz * s0], p1 = [a[0] + ux * s1, lo, a[1] + uz * s1];
        const p2 = [p1[0], hi, p1[2]], p3 = [p0[0], hi, p0[2]];
        triFacing(out, p0, p1, p2, nx, 0, nz); triFacing(out, p0, p2, p3, nx, 0, nz);
      };
      for (const [s0, s1] of pieces) q(s0, s1, y0, y1);
      for (const [g0, g1, h] of gaps) if (h < y1) q(g0, g1, Math.max(h, y0), y1);
    }
  }
}

/** Ring footprint (outer minus holes) as collision triangles, with passages (oriented rects) cut out. */
function ringSolids(outer: P2[], holes: P2[][], cuts: P2[][], out: Solid[], top = 21.2) {
  const v = (p: P2) => new THREE.Vector2(p[0], p[1]);
  const all = [...outer, ...holes.flat()];
  const tris = THREE.ShapeUtils.triangulateShape(outer.map(v), holes.map((h) => h.map(v)));
  const rec = (t: P2[], depth: number) => {
    if (Math.abs(polyArea(t)) < 0.05) return;
    if (!cuts.some((c) => convexOverlap(t, c))) { out.push(polySolid(t, top)); return; }
    if (depth >= 7) return;
    const m = (a: P2, b: P2): P2 => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    const ab = m(t[0], t[1]), bc = m(t[1], t[2]), ca = m(t[2], t[0]);
    rec([t[0], ab, ca], depth + 1); rec([ab, t[1], bc], depth + 1); rec([ca, bc, t[2]], depth + 1); rec([ab, bc, ca], depth + 1);
  };
  for (const [i, j, k] of tris) rec([all[i], all[j], all[k]], 0);
}

/* ------------------------------------------------------------------ the estate */
export class Estate {
  group = new THREE.Group();
  interior = new THREE.Group();
  solids: Solid[] = [];
  ceilings: Ceiling[] = [];
  zones: Zone[] = [];
  /** gates in the estate fence (centre, width, outward normal, along-fence direction): police posts go here */
  vehicleGates: { x: number; z: number; w: number; nx: number; nz: number; ux: number; uz: number }[] = [];
  /** the two houses: every seat (row, matrix: local +x faces the chair), the chair (M on the flat wall, n into the
      room, u along it), and the room outline — used to seat the members and run the sittings */
  chambers: { kind: 'lok' | 'rajya'; room: P2[]; seats: { row: number; m: THREE.Matrix4 }[]; M: P2; nx: number; nz: number; ux: number; uz: number; S: P2; ceilY: number;
    /** seat rows: first radius, step, count, half-angle, centre angle; doors in the walls */
    r0: number; dr: number; rows: number; amax: number; base: number; doors: P2[] }[] = [];
  /** the porches: centre, outward normal d, along-facade u, big (ceremonial, named) or public */
  porches: { x: number; z: number; dx: number; dz: number; ux: number; uz: number; big: boolean; name: string; D: number; W: number; steps: number;
    /** the two bronze door leaves (big porches): hinge pivots, open = rotate by +-angle */
    leaves: THREE.Object3D[] }[] = [];
  /** Areas where the generic city builder must not put buildings / random trees. */
  noBuild: P2[][] = [];
  noTrees: P2[][] = [];
  treeSpots: P2[] = [];
  outlines: P2[][] = [];     // for the minimap
  private pendulum = new THREE.Group();
  private pendTop = new THREE.Vector3();
  private flagMesh: THREE.Mesh | null = null;
  private flagBase: Float32Array | null = null;

  constructor(private d: EstateData, roads: { p: P2[]; w: number; b: 0 | 1; d?: 0 | 1 }[]) {
    d.fence = clearOfRoads(d.fence, roads);
    const byId = new Map(d.buildings.map((b) => [b.id, b]));
    const np = byId.get(ID.newParl), op = byId.get(ID.oldParl);
    this.noTrees.push(d.fence);
    if (np) this.buildNew(np, byId);
    if (op) this.buildOld(op);
    this.buildGrounds(roads, np, op);
  }

  get fenceLine(): P2[] { return this.d.fence; }
  addCeiling(pts: P2[], y: number) { this.ceilings.push({ pts, y, ...bb(pts) }); }
  /** roof tops you can stand / land on (helicopter, parachute): outline, courtyards cut out, height */
  roofs: { pts: P2[]; holes: P2[][]; y: number; minx: number; maxx: number; minz: number; maxz: number }[] = [];
  private roofFlat(pts: P2[], holes: P2[][], y: number, up: boolean) {
    this.roofs.push({ pts, holes, y, ...bb(pts) });
    return flat(pts, holes, y, up);
  }

  /* ================================================================ new Parliament */
  private buildNew(np: EstateBuilding, byId: Map<number, EstateBuilding>) {
    const P = new Parts();
    const outer = np.outer;
    // the big inner ring that holds the chambers and the hall (the largest hole in the outline)
    const zone = np.inner.reduce((a, b) => (Math.abs(polyArea(a)) > Math.abs(polyArea(b)) ? a : b));
    const hall = byId.get(ID.hall)!.outer, stambh = byId.get(ID.stambh)!.outer;
    const lok = byId.get(ID.lokSabha)!.outer, rajya = byId.get(ID.rajyaSabha)!.outer;
    const lokLobby = byId.get(ID.lokLobby)!.outer, rajyaLobby = byId.get(ID.rajyaLobby)!.outer;
    const hex = byId.get(ID.hexBlock)!, hexOuter = hex.outer;
    const court = np.inner.find((r) => pointInPoly(cen(r)[0], cen(r)[1], hexOuter) && Math.abs(polyArea(r)) > 300 && Math.abs(polyArea(r)) < Math.abs(polyArea(hexOuter)) * 0.8)
      ?? hexOuter.map((p) => { const c = cen(hexOuter); return [c[0] + (p[0] - c[0]) * 0.6, c[1] + (p[1] - c[1]) * 0.6] as P2; });
    const C = cen(outer);
    this.noBuild.push(outer);
    this.outlines.push(outer);
    this.zones.push({ x: C[0], z: C[1], r: 100, name: 'Sansad Bhavan (New Parliament)' });

    const H = 21;                 // parapet height of the office ring
    // ---------- arm ends: the short end edges of the hall outline that touch the inner zone
    const armEnds: { m: P2; u: P2; w: number }[] = [];
    for (let i = 0; i < hall.length; i++) {
      const a = hall[i], b = hall[(i + 1) % hall.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const m: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (L > 3 && L < 6.5) {
        let best = Infinity;
        for (let j = 0; j < zone.length; j++) {
          const p = zone[j], q = zone[(j + 1) % zone.length];
          const c = closestOnSeg(m[0], m[1], p[0], p[1], q[0], q[1]);
          best = Math.min(best, Math.hypot(c.x - m[0], c.z - m[1]));
        }
        if (best < 2) armEnds.push({ m, u: [(b[0] - a[0]) / L, (b[1] - a[1]) / L], w: L });
      }
    }
    // ---------- foyers: from each arm end straight out to the facade (the three public entrances)
    const foyers: { a: P2; f: P2; dir: P2; rect: P2[]; w: number }[] = [];
    for (const e of armEnds) {
      let best = Infinity, f: P2 = e.m;
      for (let j = 0; j < outer.length; j++) {
        const p = outer[j], q = outer[(j + 1) % outer.length];
        const c = closestOnSeg(e.m[0], e.m[1], p[0], p[1], q[0], q[1]);
        const d = Math.hypot(c.x - e.m[0], c.z - e.m[1]);
        if (d < best) { best = d; f = [c.x, c.z]; }
      }
      const L = Math.hypot(f[0] - e.m[0], f[1] - e.m[1]), dir: P2 = [(f[0] - e.m[0]) / L, (f[1] - e.m[1]) / L];
      const w = 9, mid: P2 = [(f[0] + e.m[0]) / 2, (f[1] + e.m[1]) / 2];
      foyers.push({ a: e.m, f, dir, w, rect: rectPts(mid[0], mid[1], dir[0], dir[1], L / 2 + 0.6, w / 2) });
    }
    const foyerDoorsOut: Door[] = foyers.map((f) => ({ x: f.f[0], z: f.f[1], w: f.w - 0.6, h: 7.5 }));
    const foyerDoorsIn: Door[] = foyers.map((f) => ({ x: f.a[0], z: f.a[1], w: f.w - 0.6, h: 7.5 }));

    // ---------- office ring: walls, facades, roof, collision
    const fac: number[] = [], facIn: number[] = [];
    P.facade(fac, outer, 0, H, false, foyerDoorsOut);
    P.facade(facIn, zone, 0, H, true, foyerDoorsIn);
    P.buff.tris(fac, BUFF).tris(facIn, BUFF);
    P.roof.add(this.roofFlat(outer, [zone], H, true), 0xe4dccb);
    ringSolids(outer, [zone], foyers.map((f) => f.rect), P.solids);
    this.facadeDetail(P, outer, false, H, foyerDoorsOut);
    this.facadeDetail(P, zone, true, H, foyerDoorsIn, true);
    for (const f of foyers) {
      const L = Math.hypot(f.f[0] - f.a[0], f.f[1] - f.a[1]);
      const ring: P2[] = rectPts((f.f[0] + f.a[0]) / 2, (f.f[1] + f.a[1]) / 2, f.dir[0], f.dir[1], L / 2, f.w / 2);
      // side walls only (the two long edges): edges 1 and 3 of rectPts run along the normal, 0 and 2 along u
      P.walls(P.buff, [ring[0], ring[1]], 0, 7.5, 0.8, 0xf3e2c0, [], true, false);
      P.walls(P.buff, [ring[2], ring[3]], 0, 7.5, 0.8, 0xf3e2c0, [], true, false);
      // inner end wall with the arm-width door; outer end open
      P.walls(P.plain, [ring[3], ring[0]], 0, 7.5, 0.8, CREAM, [{ x: f.a[0], z: f.a[1], w: 5.2, h: 6 }], true, false);
      P.plain.add(flat(ring, [], 7.5, false), 0xf4eee2);
      this.floor(ring, marbleTex(), 4);
      this.addCeiling(ring, 7.5);
      this.lightStrips(f.a, f.f, 7.4);
    }

    // ---------- porches + guardian statues: ceremonial at the corners (named gates), public at the foyers
    const gateNames = this.d.gates.filter((g) => pointInPoly(g.x, g.z, this.expand(outer, 4)) || Math.hypot(g.x - C[0], g.z - C[1]) < 120);
    for (const g of gateNames) {
      if (!/Shakti|Gyan|Karma/.test(g.name)) continue;
      const dx = g.x - C[0], dz = g.z - C[1], l = Math.hypot(dx, dz);
      // which creature: north corner = Gaja, south = Ashwa, east = Garuda
      const kind: Guardian = Math.abs(dx) > Math.abs(dz) && dx > 0 ? 'garuda' : dz < 0 ? 'gaja' : 'ashwa';
      this.porch(P, g.x, g.z, dx / l, dz / l, kind, true, g.name);
    }
    for (const f of foyers) {
      const dx = f.dir[0], dz = f.dir[1];
      const kind: Guardian = dx < -0.7 ? 'makar' : dz < 0 ? 'hamsa' : 'shardula';
      this.porch(P, f.f[0], f.f[1], dx, dz, kind, false, '');
    }

    // ---------- inner zone: open courts (lawns), with the roofed rooms cut out
    this.lawnB.add(flat(zone, [hall, lok, rajya, lokLobby, rajyaLobby, hexOuter].map((r) => this.expand(r, -0.3)), 0.02, true), LAWN);
    // ---------- Constitution Hall + corridor arms
    const hallDoors: Door[] = armEnds.map((e) => ({ x: e.m[0], z: e.m[1], w: e.w + 1, h: 9 }));
    // passages: hall -> lobbies, lobbies -> chambers, hall -> courtyard block
    const passages: { a: P2; b: P2; w: number }[] = [];
    const link = (from: P2[], to: P2[], t: number, w: number) => {
      // pick the edge of `to` nearest to the centre of `from`, put a door at fraction t along it, and its mirror on `from`
      const fc = cen(from);
      let bi = 0, bd = Infinity;
      for (let i = 0; i < to.length; i++) {
        const a = to[i], b = to[(i + 1) % to.length];
        if (Math.hypot(b[0] - a[0], b[1] - a[1]) < w + 2) continue;
        const c = closestOnSeg(fc[0], fc[1], a[0], a[1], b[0], b[1]);
        const d = Math.hypot(c.x - fc[0], c.z - fc[1]);
        if (d < bd) { bd = d; bi = i; }
      }
      const a = to[bi], b = to[(bi + 1) % to.length];
      const pb: P2 = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      // the matching point on `from`: closest point of its outline
      let pa: P2 = pb, ad = Infinity;
      for (let i = 0; i < from.length; i++) {
        const p = from[i], q = from[(i + 1) % from.length];
        const c = closestOnSeg(pb[0], pb[1], p[0], p[1], q[0], q[1]);
        const d = Math.hypot(c.x - pb[0], c.z - pb[1]);
        if (d < ad) { ad = d; pa = [c.x, c.z]; }
      }
      passages.push({ a: pa, b: pb, w });
    };
    link(hall, lokLobby, 0.35, 3.6);
    link(hall, rajyaLobby, 0.35, 3.6);
    link(lokLobby, lok, 0.22, 3.2); link(lokLobby, lok, 0.78, 3.2);
    link(rajyaLobby, rajya, 0.22, 3.2); link(rajyaLobby, rajya, 0.78, 3.2);
    link(hall, court, 0.5, 4.5);              // straight through the hexagon block into the banyan courtyard
    const doorsOf = (end: 'a' | 'b', h: number): Door[] => passages.map((p) => ({ x: p[end][0], z: p[end][1], w: p.w, h }));
    const allDoors = [...doorsOf('a', 3.6), ...doorsOf('b', 3.6)];
    // where a passage crosses the hexagon's outer wall, cut a door there too
    for (const p of passages) for (let i = 0; i < hexOuter.length; i++) {
      const a = hexOuter[i], b = hexOuter[(i + 1) % hexOuter.length];
      const r = [p.b[0] - p.a[0], p.b[1] - p.a[1]], s = [b[0] - a[0], b[1] - a[1]];
      const den = r[0] * s[1] - r[1] * s[0];
      if (Math.abs(den) < 1e-9) continue;
      const t = ((a[0] - p.a[0]) * s[1] - (a[1] - p.a[1]) * s[0]) / den, u = ((a[0] - p.a[0]) * r[1] - (a[1] - p.a[1]) * r[0]) / den;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) allDoors.push({ x: p.a[0] + r[0] * t, z: p.a[1] + r[1] * t, w: p.w, h: 3.6 });
    }

    // hall + arms: walls, marble floor, ceiling at 9.8 with the stambh light-well rising to 30
    P.walls(P.buff, hall, 0, 10, 0.8, 0xf3e2c0, [...hallDoors, ...allDoors]);          // carved sandstone, as inside the real building
    P.walls(P.red, hall, 0, 1.0, 0.86, RED, [...hallDoors, ...allDoors], false);         // red granite skirting
    P.walls(P.dark, hall, 1.0, 2.3, 0.84, WOOD, [...hallDoors, ...allDoors], false);      // teak panelling
    this.floor(hall, marbleTex(), 4);
    P.plain.add(flat(hall, [stambh], 9.8, false), 0xf6f0e4);
    P.roof.add(this.roofFlat(hall, [stambh], 10.2, true), 0xe4dccb);
    this.addCeiling(stambh, 30);
    this.addCeiling(hall, 9.8);
    // stambh drum: inside faces cream with red bands, outside buff; star-map ceiling, roof, emblem
    const drumIn: number[] = [], drumOut: number[] = [];
    P.facade(drumIn, stambh, 9.8, 30.4, true); P.facade(drumOut, stambh, 10.2, 31, false);
    P.plain.tris(drumIn, CREAM); P.buff.tris(drumOut, BUFF);
    for (const y of [14, 19, 24, 29]) { const r: number[] = []; P.facade(r, this.expand(stambh, -0.05), y, y + 0.5, true); P.red.tris(r, RED); }
    const sc = cen(stambh), sb = bb(stambh), S = Math.max(sb.maxx - sb.minx, sb.maxz - sb.minz) * 1.05;
    this.texFlat(stambh, 30.3, starCeiling(), S, sc, false);
    P.roof.add(this.roofFlat(stambh, [], 31, true), 0xe4dccb);
    P.red.box(7, 2.2, 7, RED, sc[0], 32.1, sc[1]).box(7.6, 0.3, 7.6, BUFF, sc[0], 33.35, sc[1]);
    const lc = lionCapital().mesh(new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.75, roughness: 0.35 }));
    lc.position.set(sc[0], 33.5, sc[1]); lc.rotation.y = 0.35; lc.castShadow = true;
    this.group.add(lc);
    // Foucault pendulum hanging from the star ceiling
    this.pendTop.set(sc[0], 30.2, sc[1]);
    const wire = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 27, 4), new THREE.MeshStandardMaterial({ color: 0x777777, metalness: 0.9, roughness: 0.3 }));
    wire.position.y = -13.5;
    const bob = new THREE.Mesh(new THREE.SphereGeometry(0.42, 16, 12), new THREE.MeshStandardMaterial({ color: 0xb8914a, metalness: 0.9, roughness: 0.25 }));
    bob.position.y = -27;
    this.pendulum.add(wire, bob);
    this.pendulum.position.copy(this.pendTop);
    this.interior.add(this.pendulum);
    P.dark.cyl(2.6, 2.6, 0.12, 0x2b2b2b, sc[0], 0.13, sc[1], 32);          // dial ring under the pendulum
    P.plain.cyl(2.3, 2.3, 0.14, 0xe9e2d4, sc[0], 0.14, sc[1], 32);
    // murals and benches in the hall
    this.hallDressing(P, hall, stambh, [...hallDoors, ...allDoors]);
    for (const e of armEnds) this.lightStrips(e.m, cen(hall), 9.7);

    // ---------- lobbies
    for (const lb of [lokLobby, rajyaLobby]) {
      P.walls(P.plain, lb, 0, 8, 0.8, 0xd9c7a5, allDoors);
      P.walls(P.dark, lb, 0, 2.6, 0.86, WOOD, allDoors, false);
      this.floor(lb, carpetTex(lb === lokLobby ? '#24564f' : '#6d1f2a', '#c9a24e'), 3);
      P.plain.add(flat(lb, [], 8, false), 0xf3ead8);
      P.roof.add(this.roofFlat(lb, [], 15, true), 0xe4dccb);
      const top: number[] = []; P.facade(top, lb, 8, 15, false); P.buff.tris(top, BUFF);
      this.addCeiling(lb, 8);
      const c = cen(lb);
      this.lightStrips([c[0] - 6, c[1]], [c[0] + 6, c[1]], 7.9);
    }
    // ---------- the two chambers
    this.chamber(P, lok, lokLobby, 'lok', allDoors);
    this.chamber(P, rajya, rajyaLobby, 'rajya', allDoors);

    // ---------- passages (short corridors between the blocks)
    for (const p of passages) {
      const L = Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]);
      if (L < 0.3) continue;
      const u: P2 = [(p.b[0] - p.a[0]) / L, (p.b[1] - p.a[1]) / L];
      const ring = rectPts((p.a[0] + p.b[0]) / 2, (p.a[1] + p.b[1]) / 2, u[0], u[1], L / 2, p.w / 2 + 0.4);
      P.walls(P.buff, [ring[0], ring[1]], 0, 4.2, 0.8, 0xf3e2c0, [], true, false);
      P.walls(P.buff, [ring[2], ring[3]], 0, 4.2, 0.8, 0xf3e2c0, [], true, false);
      P.plain.add(flat(ring, [], 4.2, false), 0xf4eee2);
      P.roof.add(this.roofFlat(ring, [], 4.6, true), 0xe4dccb);
      this.floor(ring, marbleTex(), 4);
      this.addCeiling(ring, 4.2);
    }

    // ---------- the courtyard block (hexagon) with the banyan tree
    const hexPass = passages.filter((p) => pointInPoly(p.b[0], p.b[1], this.expand(hexOuter, 1)) || pointInPoly(p.a[0], p.a[1], this.expand(hexOuter, 1)));
    const hexCuts = hexPass.map((p) => {
      const L = Math.max(0.5, Math.hypot(p.b[0] - p.a[0], p.b[1] - p.a[1]));
      return rectPts((p.a[0] + p.b[0]) / 2, (p.a[1] + p.b[1]) / 2, (p.b[0] - p.a[0]) / L, (p.b[1] - p.a[1]) / L, L / 2 + 0.5, p.w / 2);
    });
    const hexDoors = allDoors;
    const hf: number[] = [], hi: number[] = [];
    P.facade(hf, hexOuter, 0, 21, false, hexDoors); P.facade(hi, court, 0, 21, true, hexDoors);
    P.buff.tris(hf, BUFF).tris(hi, BUFF);
    P.roof.add(this.roofFlat(hexOuter, [court], 21, true), 0xe4dccb);
    ringSolids(hexOuter, [court], hexCuts, P.solids);
    this.facadeDetail(P, court, true, 21, hexDoors, true);
    this.lawn(court, 0.07);
    const cc = cen(court);
    this.banyan(P, cc[0], cc[1]);
    for (let i = 0; i < court.length; i++) {         // benches round the courtyard
      const a = court[i], b = court[(i + 1) % court.length];
      const [nx, nz] = edgeNormal(court, a, b, true);
      const mx = (a[0] + b[0]) / 2 + nx * 3, mz = (a[1] + b[1]) / 2 + nz * 3;
      if (hexDoors.some((d) => Math.hypot(d.x - mx, d.z - mz) < 6)) continue;
      this.bench(P, mx, mz, Math.atan2(-(b[1] - a[1]), b[0] - a[0]));
    }

    // ---------- trees in the open courts of the inner zone (not inside any room)
    const rooms = [hall, lok, rajya, lokLobby, rajyaLobby, hexOuter, ...passages.map((p) => rectPts((p.a[0] + p.b[0]) / 2, (p.a[1] + p.b[1]) / 2, 1, 0, 6, 6))];
    const zb = bb(zone), rnd = mulberry32(4);
    for (let i = 0; i < 400 && this.treeSpots.length < 26; i++) {
      const x = zb.minx + rnd() * (zb.maxx - zb.minx), z = zb.minz + rnd() * (zb.maxz - zb.minz);
      if (!pointInPoly(x, z, this.expand(zone, -4))) continue;
      if (rooms.some((r) => pointInPoly(x, z, this.expand(r, 5)))) continue;
      if (this.treeSpots.some((t) => Math.hypot(t[0] - x, t[1] - z) < 9)) continue;
      this.treeSpots.push([x, z]);
    }
    // ---------- flag on the roof above the north (Gaja) corner
    const north = outer.reduce((a, b) => (b[1] < a[1] ? b : a));
    this.flag(P, north[0] + (C[0] - north[0]) * 0.12, north[1] + (C[1] - north[1]) * 0.12, H, 12);

    this.flush(P, this.group, true);
  }

  /** Bays of pilasters, windows, string courses, chhajja and jali parapet along a facade. */
  private facadeDetail(P: Parts, ring: P2[], into: boolean, H: number, doors: Door[], inner = false) {
    const win: number[] = [];
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], c = ring[(i + 1) % ring.length];
      const L = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (L < 3) continue;
      const [nx, nz] = edgeNormal(ring, a, c, into);
      const ux = (c[0] - a[0]) / L, uz = (c[1] - a[1]) / L, ang = Math.atan2(-uz, ux);
      const at = (s: number, o: number): [number, number] => [a[0] + ux * s + nx * o, a[1] + uz * s + nz * o];
      const mid = at(L / 2, 0);
      const doorHere = (s: number) => doors.some((d) => Math.hypot(d.x - (a[0] + ux * s), d.z - (a[1] + uz * s)) < d.w / 2 + 1.2);
      // plinth, string courses, chhajja, coping (continuous along the edge)
      const band = (y0: number, y1: number, o: number, col: number, skipDoors = false) => {
        if (skipDoors && doors.length) {
          const { pieces } = cutEdge(a, c, doors.map((d) => ({ ...d, w: d.w + 0.4 })));
          for (const [s0, s1] of pieces) { const m = at((s0 + s1) / 2, o / 2); P.red.box(s1 - s0, y1 - y0, o, col, m[0], (y0 + y1) / 2, m[1], ang); }
          return;
        }
        const m = at(L / 2, o / 2);
        P.red.box(L + o, y1 - y0, o, col, m[0], (y0 + y1) / 2, m[1], ang);
      };
      band(0, 1.3, inner ? 0.3 : 0.55, DARKRED, true);
      band(1.3, 5.4, 0.22, RED, true);
      band(5.4, 6.0, 0.6, RED);
      band(H - 3.6, H - 3.2, inner ? 0.9 : 1.5, RED);        // chhajja
      band(H - 0.35, H + 0.05, 0.45, RED);                    // coping
      band(H - 3.2, H - 0.35, 0.12, RED);                     // red parapet face
      // bays
      const bays = Math.max(1, Math.round(L / 5));
      const bw = L / bays;
      for (let j = 0; j <= bays; j++) {
        const s = j * bw;
        if (doorHere(s)) continue;
        const p = at(s, 0.3);
        P.buff.box(0.9, H - 3.6 - 6, 0.6, CREAM, p[0], 6 + (H - 9.6) / 2, p[1], ang);       // two-storey pilaster
        if (!inner) P.red.box(1.1, 4.1, 0.5, RED, p[0], 1.3 + 2.05, p[1], ang);              // ground-storey pier
      }
      for (let j = 0; j < bays; j++) {
        const s = (j + 0.5) * bw;
        if (doorHere(s)) continue;
        const ww = Math.min(2.4, bw * 0.5);
        const quad = (y0: number, y1: number, o: number, half: number, out: number[]) => {
          const p0 = at(s - half, o), p1 = at(s + half, o);
          triFacing(out, [p0[0], y0, p0[1]], [p1[0], y0, p1[1]], [p1[0], y1, p1[1]], nx, 0, nz);
          triFacing(out, [p0[0], y0, p0[1]], [p1[0], y1, p1[1]], [p0[0], y1, p0[1]], nx, 0, nz);
        };
        quad(1.8, 5.0, 0.25, ww * 0.6, win);                                                  // ground-floor openings
        for (const y of [6.8, 10.6]) quad(y, y + 3.0, 0.03, ww / 2, win);                     // upper windows (jali)
        const sp = at(s, 0.08);
        P.red.box(ww + 0.3, 0.35, 0.18, RED, sp[0], 10.1, sp[1], ang);                        // spandrel band
        if (H > 15) {
          const jy = H - 2.9, jh = 2.2;
          const j0 = at(s - bw * 0.36, 0.14), j1 = at(s + bw * 0.36, 0.14);
          const jali: number[] = [];
          triFacing(jali, [j0[0], jy, j0[1]], [j1[0], jy, j1[1]], [j1[0], jy + jh, j1[1]], nx, 0, nz);
          triFacing(jali, [j0[0], jy, j0[1]], [j1[0], jy + jh, j1[1]], [j0[0], jy + jh, j0[1]], nx, 0, nz);
          this.jaliQuads.push(...jali);
        }
      }
      void mid;
    }
    P.glass.tris(win, GLASS);
  }
  private jaliQuads: number[] = [];

  /** Ceremonial (big, 6 columns, wide steps) or public (4 columns) porch with a pair of guardian statues. */
  private porch(P: Parts, x: number, z: number, dx: number, dz: number, kind: Guardian, big: boolean, name: string) {
    const ux = -dz, uz = dx, ang = Math.atan2(-uz, ux);   // u runs along the facade
    const W = big ? 22 : 14, D = big ? 10 : 7, colH = big ? 15 : 10.5, nCol = big ? 6 : 4;
    const steps = big ? 7 : 4, leaves: THREE.Object3D[] = [];
    this.porches.push({ x, z, dx, dz, ux, uz, big, name, D, W, steps, leaves });
    const at = (s: number, o: number): [number, number] => [x + ux * s + dx * o, z + uz * s + dz * o];
    // stepped red platform
    for (let i = 0; i < steps; i++) {
      const o = D * (1 - i / steps) / 2 + 1, m = at(0, o);
      P.red.box(W + (steps - i) * 1.2, 0.18 * (i + 1), D * (1 - i / steps) + 2, i % 2 ? RED : DARKRED, m[0], 0.09 * (i + 1), m[1], ang);
    }
    // columns
    for (let i = 0; i < nCol; i++) {
      const s = -W / 2 + 1.4 + (i * (W - 2.8)) / (nCol - 1);
      const p = at(s, D);
      P.buff.box(1.5, colH, 1.5, CREAM, p[0], colH / 2, p[1], ang);
      P.red.box(1.9, 0.6, 1.9, RED, p[0], 0.3, p[1], ang).box(1.9, 0.7, 1.9, RED, p[0], colH - 0.35, p[1], ang);
      this.solids.push({ kind: 'circle', x: p[0], z: p[1], r: 0.95, top: colH + 1.5 });
    }
    // canopy: entablature + slab, with the chakra disc on the front
    const cm = at(0, D / 2 + 0.3);
    P.buff.box(W + 1, 1.6, D + 2.4, BUFF, cm[0], colH + 0.8, cm[1], ang);
    P.red.box(W + 1.6, 0.5, D + 3, RED, cm[0], colH + 1.85, cm[1], ang);
    const ch = at(0, D + 1.25), face = Math.atan2(dx, dz);   // disc axis (local z) points out along d
    P.dark.add(new THREE.TorusGeometry(1.1, 0.12, 6, 24), 0x24346e, ch[0], colH + 0.8, ch[1], 0, face, 0);
    for (let k = 0; k < 12; k++) P.dark.box(0.06, 2.1, 0.06, 0x24346e, ch[0], colH + 0.8, ch[1], face, 0, (k / 12) * Math.PI);
    // big bronze doors (closed on the ceremonial porches; the public ones open into the foyers)
    if (big) {
      const dm = at(0, 0.35), top = 0.18 * steps;
      P.dark.box(7.8, 0.6, 0.6, GOLD, dm[0], 9.2, dm[1], ang);
      // two bronze leaves on hinges (they open for VIPs), with brass studs; a lit vestibule behind them
      const bronze = this.doorMat ??= new THREE.MeshStandardMaterial({ color: 0x5b4024, roughness: 0.45, metalness: 0.55 });
      const stud = this.studMat ??= new THREE.MeshStandardMaterial({ color: 0xc9a54a, roughness: 0.3, metalness: 0.8 });
      for (const sd of [-1, 1]) {
        const pv = new THREE.Group(), hp = at(sd * 3.5, 0.35);
        pv.position.set(hp[0], top, hp[1]); pv.rotation.y = ang;
        const leaf = new THREE.Mesh(new THREE.BoxGeometry(3.5, 9 - top, 0.3), bronze);
        leaf.position.set(-sd * 1.75, (9 - top) / 2, 0); leaf.castShadow = true; pv.add(leaf);
        for (let r = 0; r < 6; r++) for (let c = 0; c < 3; c++) {
          const st = new THREE.Mesh(this.studGeo ??= new THREE.SphereGeometry(0.07, 6, 4), stud);
          st.position.set(-sd * (0.6 + c * 1.15), 1 + r * 1.3, 0.17); pv.add(st);
        }
        pv.userData.side = sd;
        this.group.add(pv); leaves.push(pv);
      }
      const vb = new THREE.Mesh(new THREE.BoxGeometry(7.2, 9, 4), new THREE.MeshStandardMaterial({ color: 0xe8d6b0, roughness: 0.8, side: THREE.BackSide, emissive: 0x3a2a14 }));
      const vc = at(0, -1.9); vb.position.set(vc[0], 4.5 + top * 0.5, vc[1]); vb.rotation.y = ang; this.group.add(vb);
      // the doorway is closed off by a thin wall of solid at the door line (a VIP's way in is opened by the game)
      this.solids.push(polySolid(rectPts(x + dx * 0.35, z + dz * 0.35, ux, uz, W / 2 - 1, 0.3), 9.6));
    }
    // guardian statues either side of the steps, facing out
    for (const s of [-1, 1]) {
      const p = at(s * (W / 2 + 2.6), D + 1.5);
      const m = guardian(kind).mesh(this.statueMat ??= new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.75 }));
      m.position.set(p[0], 0, p[1]);
      m.rotation.y = Math.atan2(-dz, dx);
      m.castShadow = true;
      this.group.add(m);
      this.solids.push(polySolid(rectPts(p[0], p[1], dx, dz, 1.9, 1.05), 4.2));
    }
    void name;
  }
  private statueMat?: THREE.Material;
  private doorMat?: THREE.Material; private studMat?: THREE.Material; private studGeo?: THREE.BufferGeometry;

  /** Lok Sabha / Rajya Sabha: horseshoe tiers facing the presiding officer's dais on the flat side. */
  private chamber(P: Parts, room: P2[], lobby: P2[], kind: 'lok' | 'rajya', doors: Door[]) {
    const lok = kind === 'lok';
    const wall = lok ? TEAL : MAROON, seatCol = lok ? 0x2f7d6b : 0xa3303b;
    // flat side = the edge facing the lobby (longest straight edge nearest the lobby centre)
    const lc = cen(lobby);
    let fi = 0, fd = Infinity;
    for (let i = 0; i < room.length; i++) {
      const a = room[i], b = room[(i + 1) % room.length];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 30) continue;
      const c = closestOnSeg(lc[0], lc[1], a[0], a[1], b[0], b[1]);
      const d = Math.hypot(c.x - lc[0], c.z - lc[1]);
      if (d < fd) { fd = d; fi = i; }
    }
    const fa = room[fi], fb = room[(fi + 1) % room.length];
    const L = Math.hypot(fb[0] - fa[0], fb[1] - fa[1]), ux = (fb[0] - fa[0]) / L, uz = (fb[1] - fa[1]) / L;
    const [nx, nz] = edgeNormal(room, fa, fb, true);
    const M: P2 = [(fa[0] + fb[0]) / 2, (fa[1] + fb[1]) / 2];
    const S: P2 = [M[0] + nx * 3.5, M[1] + nz * 3.5];      // presiding officer
    const ceilY = 14.5;
    P.walls(P.dark, room, 0, 3.0, 0.8, WOOD, doors);
    P.walls(P.plain, room, 3.0, ceilY, 0.8, wall, [], false);
    for (const y of [3.0, 7.6]) { const r: number[] = []; P.facade(r, this.expand(room, -0.42), y, y + 0.25, true); P.dark.tris(r, GOLD); }
    this.floor(room, carpetTex(lok ? '#2f6f63' : '#8a2633', lok ? '#d8c27a' : '#e0b45c'), 3);
    const rb = bb(room), size = Math.max(rb.maxx - rb.minx, rb.maxz - rb.minz) * 1.1, rc = cen(room);
    this.texFlat(room, ceilY, lok ? peacockCeiling() : lotusCeiling(), size, rc, false);
    P.roof.add(this.roofFlat(room, [], 15.4, true), 0xe4dccb);
    const top: number[] = []; P.facade(top, room, ceilY, 15.4, false); P.buff.tris(top, BUFF);
    this.addCeiling(room, ceilY);
    // seats: rows on arcs around S, rising in tiers
    const seatB = new Builder();
    seatB.box(0.55, 0.12, 0.5, seatCol, 0, 0.45, 0).box(0.1, 0.65, 0.5, seatCol, -0.27, 0.8, 0).box(0.4, 0.06, 0.52, 0x3b2716, 0.45, 0.78, 0).box(0.06, 0.4, 0.5, 0x3b2716, 0.62, 0.55, 0);
    const seatGeo = seatB.geometry();
    const inner = this.expand(room, -1.6);
    const mats: THREE.Matrix4[] = [], tiers: THREE.Matrix4[] = [], rowOf: number[] = [];
    const r0 = lok ? 8.5 : 9, rows = lok ? 14 : 11, dr = lok ? 1.25 : 1.4, amax = (lok ? 72 : 68) * Math.PI / 180;
    const q = new THREE.Quaternion(), e = new THREE.Euler(), one = new THREE.Vector3(1, 1, 1);
    const base = Math.atan2(nz, nx);
    for (let i = 0; i < rows; i++) {
      const r = r0 + i * dr, y = i * 0.32;
      const n = Math.floor((2 * amax * r) / 0.78);
      for (let k = 0; k <= n; k++) {
        if (k % 9 === 4) continue;                    // aisles
        const a = base - amax + (2 * amax * k) / n;
        const x = S[0] + Math.cos(a) * r, z = S[1] + Math.sin(a) * r;
        if (!pointInPoly(x, z, inner)) continue;
        const face = Math.atan2(-(S[1] - z), S[0] - x);   // local +x towards S
        e.set(0, face, 0); q.setFromEuler(e);
        mats.push(new THREE.Matrix4().compose(new THREE.Vector3(x, 0.1 + y, z), q, one)); rowOf.push(i);
        if (y > 0) tiers.push(new THREE.Matrix4().compose(new THREE.Vector3(x, 0.1 + y / 2, z), q, new THREE.Vector3(dr + 0.02, y, 0.8)));
      }
    }
    const seats = new THREE.InstancedMesh(seatGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7 }), mats.length);
    mats.forEach((m, i) => seats.setMatrixAt(i, m));
    const tierMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: lok ? 0x2a5c53 : 0x6e2229, roughness: 0.9 }), Math.max(1, tiers.length));
    tiers.forEach((m, i) => tierMesh.setMatrixAt(i, m));
    tierMesh.count = tiers.length;
    seats.receiveShadow = tierMesh.receiveShadow = true;
    this.interior.add(seats, tierMesh);
    const onWall = (d: Door) => room.some((a, i) => { const b = room[(i + 1) % room.length], c = closestOnSeg(d.x, d.z, a[0], a[1], b[0], b[1]); return Math.hypot(c.x - d.x, c.z - d.z) < 1.2; });
    this.chambers.push({ kind, room, seats: mats.map((m, i) => ({ row: rowOf[i], m })), M, nx, nz, ux, uz, S, ceilY, r0, dr, rows, amax, base,
      doors: doors.filter(onWall).map((d) => [d.x, d.z] as P2) });
    // on every desk: a gooseneck microphone, a nameplate, papers and a tablet (the House went paperless-ish)
    const deskKit: [THREE.BufferGeometry, number, THREE.Matrix4][] = [
      [new THREE.CylinderGeometry(0.006, 0.006, 0.34, 5), 0x1b1b1b, new THREE.Matrix4().compose(new THREE.Vector3(0.56, 0.98, -0.16), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 0.5)), one)],
      [new THREE.CylinderGeometry(0.014, 0.012, 0.05, 6), 0x101010, new THREE.Matrix4().compose(new THREE.Vector3(0.45, 1.13, -0.16), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 1.2)), one)],
      [new THREE.BoxGeometry(0.03, 0.06, 0.2), 0xd9c27a, new THREE.Matrix4().makeTranslation(0.62, 0.84, 0.12)],
      [new THREE.BoxGeometry(0.22, 0.008, 0.3), 0xf6f4ee, new THREE.Matrix4().compose(new THREE.Vector3(0.44, 0.815, 0.05), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0.12, 0)), one)],
      [new THREE.BoxGeometry(0.16, 0.01, 0.24), 0x15181c, new THREE.Matrix4().compose(new THREE.Vector3(0.5, 0.82, -0.02), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 0.15)), one)],
    ];
    const tmp = new THREE.Matrix4();
    for (const [geo, col, local] of deskKit) {
      const im = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ color: col, roughness: col === 0x15181c ? 0.25 : 0.6, metalness: col === 0x101010 || col === 0x1b1b1b ? 0.4 : 0 }), mats.length);
      mats.forEach((m, i) => im.setMatrixAt(i, tmp.multiplyMatrices(m, local)));
      im.frustumCulled = false;
      this.interior.add(im);
    }
    // seating block collision (annular sector)
    const sec: P2[] = [];
    for (let k = 0; k <= 12; k++) { const a = base - amax + (2 * amax * k) / 12; sec.push([S[0] + Math.cos(a) * (r0 - 0.7), S[1] + Math.sin(a) * (r0 - 0.7)]); }
    for (let k = 12; k >= 0; k--) { const a = base - amax + (2 * amax * k) / 12; const R = r0 + rows * dr + 0.5; sec.push([S[0] + Math.cos(a) * R, S[1] + Math.sin(a) * R]); }
    P.solids.push(polySolid(sec, 4));
    // dais: platform, high-backed chair, officials' table, the chakra above, screens either side
    const ang = Math.atan2(-uz, ux);
    const dz0: P2 = [M[0] + nx * 2.4, M[1] + nz * 2.4];
    P.dark.box(11, 1.2, 3.6, WOOD, dz0[0], 0.6, dz0[1], ang);
    P.dark.box(1.3, 3.2, 0.5, 0x4a2c16, M[0] + nx * 1.4, 2.8, M[1] + nz * 1.4, ang);       // chair back
    P.dark.box(1.1, 0.6, 1.0, seatCol, M[0] + nx * 1.9, 1.5, M[1] + nz * 1.9, ang);
    P.dark.box(4, 0.72, 1.2, WOOD, M[0] + nx * 3.4, 1.56, M[1] + nz * 3.4, ang);            // speaker's desk (the chair stays in view)
    P.dark.box(9, 0.85, 2.2, WOOD, M[0] + nx * 6.2, 0.52, M[1] + nz * 6.2, ang);            // table of the house
    P.solids.push(polySolid(rectPts(dz0[0], dz0[1], ux, uz, 5.5, 1.8), 4.5), polySolid(rectPts(M[0] + nx * 6.2, M[1] + nz * 6.2, ux, uz, 4.5, 1.1), 1.2));
    const wheel = new THREE.TorusGeometry(1.6, 0.16, 6, 28);
    P.dark.add(wheel, 0x5a3a1c, M[0] + nx * 0.5, 8.2, M[1] + nz * 0.5, 0, Math.atan2(nx, nz), 0);
    for (let k = 0; k < 12; k++) P.dark.box(0.08, 3.1, 0.08, 0x5a3a1c, M[0] + nx * 0.5, 8.2, M[1] + nz * 0.5, ang, 0, (k / 12) * Math.PI);
    for (const s of [-1, 1]) {
      const p: P2 = [M[0] + ux * s * 10 + nx * 0.5, M[1] + uz * s * 10 + nz * 0.5];
      P.dark.box(5, 2.8, 0.15, 0x0e1418, p[0], 6.2, p[1], ang);
    }
    if (lok) {   // Sengol in its glass case, to the right of the Speaker's chair
      const rx = -nz, rz = nx;   // right of someone facing +n
      const p: P2 = [M[0] + nx * 2.2 + rx * 3.2, M[1] + nz * 2.2 + rz * 3.2];
      P.dark.cyl(0.05, 0.05, 1.5, GOLD, p[0], 1.2 + 0.75, p[1], 8);
      P.dark.sphere(0.13, GOLD, p[0], 2.75, p[1], 8, 6);
      this.glassBox(p[0], 1.2, p[1], 0.7, 1.9, 0.7);
    }
    // visitors' galleries along the curved wall
    for (let i = 0; i < room.length; i++) {
      if (i === fi) continue;
      const a = room[i], b = room[(i + 1) % room.length];
      const el = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (el < 2) continue;
      const [gx, gz] = edgeNormal(room, a, b, true);
      const m: P2 = [(a[0] + b[0]) / 2 + gx * 2.2, (a[1] + b[1]) / 2 + gz * 2.2];
      const ga = Math.atan2(-(b[1] - a[1]), b[0] - a[0]);
      P.dark.box(el, 0.5, 3.4, WOOD, m[0], 7.4, m[1], ga);
      P.dark.box(el, 1.0, 0.12, GOLD, m[0] + gx * 1.65, 8.1, m[1] + gz * 1.65, ga);
      for (let k = 0; k < Math.floor(el / 0.8); k++) {
        const t = (k + 0.5) / Math.floor(el / 0.8) - 0.5;
        P.dark.box(0.5, 0.5, 0.5, seatCol, m[0] + (b[0] - a[0]) * t, 7.9, m[1] + (b[1] - a[1]) * t, ga);
      }
    }
    // ceiling light ring
    const lr: number[] = []; P.facade(lr, this.expand(room, -0.5), ceilY - 0.6, ceilY - 0.35, true);
    this.lights.push(...lr);
  }
  private lights: number[] = [];

  private glassBox(x: number, y: number, z: number, w: number, h: number, d: number) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshStandardMaterial({ color: 0xcfe6f0, transparent: true, opacity: 0.25, roughness: 0.05, metalness: 0.1, depthWrite: false }));
    m.position.set(x, y + h / 2, z);
    this.interior.add(m);
  }

  /** Murals on the hall walls and stone benches. */
  private hallDressing(P: Parts, hall: P2[], stambh: P2[], doors: Door[]) {
    let seed = 1;
    for (let i = 0; i < hall.length; i++) {
      const a = hall[i], b = hall[(i + 1) % hall.length];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (L < 9) continue;
      const [nx, nz] = edgeNormal(hall, a, b, true);
      const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L;
      const s = L / 2, cx = a[0] + ux * s + nx * 0.46, cz = a[1] + uz * s + nz * 0.46;
      if (doors.some((d) => Math.hypot(d.x - cx, d.z - cz) < d.w / 2 + 4.5)) continue;
      const w = Math.min(10, L - 4), h = w / 2;
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: muralTex(seed++), roughness: 0.8 }));
      m.position.set(cx, 2.6 + h / 2, cz);
      m.rotation.y = Math.atan2(nx, nz);
      this.interior.add(m);
      this.bench(P, a[0] + ux * s + nx * 1.05, a[1] + uz * s + nz * 1.05, Math.atan2(-uz, ux));   // against the wall
    }
    void stambh;
  }

  private bench(P: Parts, x: number, z: number, ang: number) {
    P.buff.box(2.4, 0.12, 0.6, 0xd8c4a0, x, 0.48, z, ang);
    for (const s of [-0.9, 0.9]) P.red.box(0.3, 0.42, 0.55, RED, x + Math.cos(ang) * s, 0.21, z - Math.sin(ang) * s, ang);
    this.solids.push(polySolid(rectPts(x, z, Math.cos(ang), -Math.sin(ang), 1.25, 0.35), 0.7));
  }

  /** Light strips (unlit, glowing) along a line just under a ceiling. */
  private lightStrips(a: P2, b: P2, y: number) {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 1) return;
    const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L;
    for (let s = 1.5; s < L - 1; s += 3) {
      const p = [a[0] + ux * s, a[1] + uz * s];
      const q = rectPts(p[0], p[1], ux, uz, 0.8, 0.25);
      triFacing(this.lights, [q[0][0], y, q[0][1]], [q[1][0], y, q[1][1]], [q[2][0], y, q[2][1]], 0, -1, 0);
      triFacing(this.lights, [q[0][0], y, q[0][1]], [q[2][0], y, q[2][1]], [q[3][0], y, q[3][1]], 0, -1, 0);
    }
  }

  /** Banyan: thick trunk, aerial roots, wide layered crown. */
  private banyan(P: Parts, x: number, z: number) {
    const b = new Builder(), rnd = mulberry32(11);
    b.cyl(1.0, 1.6, 6, 0x5d4a38, x, 3, z, 10);
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2;
      b.cyl(0.35, 0.5, 5, 0x5d4a38, x + Math.cos(a) * 2.2, 6.5, z + Math.sin(a) * 2.2, 7, Math.sin(a) * 0.9, -Math.cos(a) * 0.9);
    }
    for (let i = 0; i < 22; i++) {                     // aerial roots
      const a = rnd() * Math.PI * 2, r = 3 + rnd() * 7;
      b.cyl(0.035, 0.06, 7.8, 0x6b5642, x + Math.cos(a) * r, 3.9, z + Math.sin(a) * r, 4);
    }
    const crown = new Builder();
    for (let i = 0; i < 42; i++) {
      const a = rnd() * Math.PI * 2, r = rnd() * 9;
      const s = 2.6 + rnd() * 2.2;
      crown.add(new THREE.IcosahedronGeometry(1, 1), [0x5f8f3e, 0x6f9c45, 0x527f36][i % 3], x + Math.cos(a) * r, 8.5 + rnd() * 3.5, z + Math.sin(a) * r, 0, rnd() * 3, 0, s * 1.3, s * 0.7, s * 1.3);
    }
    const tm = b.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }));
    const cm = crown.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, flatShading: true }));
    tm.castShadow = cm.castShadow = true;
    this.group.add(tm, cm);
    P.solids.push({ kind: 'circle', x, z, r: 1.7, top: 16 });
    P.dark.cyl(4.5, 4.7, 0.5, 0xa85a42, x, 0.25, z, 24);   // red stone platform round the tree
    P.solids.push({ kind: 'circle', x, z, r: 4.6, top: 0.6 });
  }

  /** Flag mast with a waving tricolour. */
  private flag(P: Parts, x: number, z: number, y0: number, h: number) {
    P.plain.cyl(0.12, 0.18, h, 0xdedede, x, y0 + h / 2, z, 8);
    const g = new THREE.PlaneGeometry(6, 4, 12, 6);
    const c = document.createElement('canvas'); c.width = 300; c.height = 200;
    const t = c.getContext('2d')!;
    t.fillStyle = '#ff9933'; t.fillRect(0, 0, 300, 67); t.fillStyle = '#ffffff'; t.fillRect(0, 67, 300, 66); t.fillStyle = '#138808'; t.fillRect(0, 133, 300, 67);
    t.strokeStyle = '#000080'; t.lineWidth = 3; t.beginPath(); t.arc(150, 100, 28, 0, Math.PI * 2); t.stroke();
    for (let k = 0; k < 24; k++) { const a = (k / 24) * Math.PI * 2; t.beginPath(); t.moveTo(150, 100); t.lineTo(150 + Math.cos(a) * 28, 100 + Math.sin(a) * 28); t.stroke(); }
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    g.translate(3, 0, 0);
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.8 }));
    m.position.set(x, y0 + h - 2.1, z);
    this.group.add(m);
    this.flagMesh = m;
    this.flagBase = Float32Array.from(g.attributes.position.array as Float32Array);
  }

  /* ================================================================ old Parliament (exterior) */
  private buildOld(op: EstateBuilding) {
    const P = new Parts();
    // fit a circle to the outline (ignoring the porches, which stick out)
    const c0 = cen(op.outer);
    const ds = op.outer.map((p) => Math.hypot(p[0] - c0[0], p[1] - c0[1])).sort((a, b) => a - b);
    const R = ds[Math.floor(ds.length * 0.35)];
    const [cx, cz] = c0;
    this.noBuild.push(op.outer);
    this.outlines.push(op.outer);
    this.zones.push({ x: cx, z: cz, r: R + 5, name: 'Samvidhan Sadan (Old Parliament)' });
    P.solids.push(polySolid(Array.from({ length: 48 }, (_, i) => { const a = (i / 48) * Math.PI * 2; return [cx + Math.cos(a) * (R + 1.2), cz + Math.sin(a) * (R + 1.2)] as P2; })));
    const SEG = 144;
    // ring band: open outer + inner walls with flat top and bottom rings (no caps over the courtyards)
    const band = (b: Builder, r0: number, r1: number, y0: number, y1: number, col: number) => {
      const h = y1 - y0, y = (y0 + y1) / 2;
      b.add(new THREE.CylinderGeometry(r1, r1, h, 72, 1, true), col, cx, y, cz);   // (inner faces are hidden under the roof)
      b.add(new THREE.RingGeometry(r0, r1, 72).rotateX(-Math.PI / 2), col, cx, y1, cz);
      b.add(new THREE.RingGeometry(r0, r1, 72).rotateX(Math.PI / 2), col, cx, y0, cz);
    };
    band(P.red, R - 5, R + 2, 0, 3.2, DARKRED);                                   // red sandstone podium
    band(P.red, R - 5, R + 1.6, 3.2, 3.5, RED);
    band(P.buff, R - 9, R - 4.5, 3.5, 18.4, BUFF);                                // inner wall behind the verandah
    for (let i = 0; i < SEG; i++) {                                              // the 144 columns
      const a = (i / SEG) * Math.PI * 2;
      P.buff.cyl(0.5, 0.55, 8.23, CREAM, cx + Math.cos(a) * (R - 0.4), 3.5 + 4.12, cz + Math.sin(a) * (R - 0.4), 8);
    }
    band(P.buff, R - 4.5, R + 0.8, 11.8, 13.4, BUFF);                            // entablature
    band(P.red, R - 1, R + 1.6, 13.4, 13.75, RED);                               // chhajja
    band(P.buff, R - 4.5, R - 1.5, 13.75, 18.2, BUFF);                           // upper storey
    band(P.red, R - 4.5, R - 1.1, 18.2, 18.6, RED);
    band(P.buff, R - 4.5, R - 1.2, 18.6, 20.6, BUFF);                            // parapet
    for (let i = 0; i < 72; i++) {                                               // upper windows
      const a = (i / 72) * Math.PI * 2 + 0.02;
      P.glass.box(1.0, 2.0, 0.2, GLASS, cx + Math.cos(a) * (R - 1.45), 15.9, cz + Math.sin(a) * (R - 1.45), -a + Math.PI / 2);
    }
    // roof ring and the inner parts: three chambers between three courtyards, the central hall dome
    P.roof.add(this.roofFlat(Array.from({ length: 72 }, (_, i) => { const a = (i / 72) * Math.PI * 2; return [cx + Math.cos(a) * (R - 1.2), cz + Math.sin(a) * (R - 1.2)] as P2; }), op.inner, 20.6, true), 0xe4dccb);
    for (const court of op.inner) {
      const w: number[] = []; P.facade(w, court, 0, 20.6, true); P.buff.tris(w, BUFF);
      this.lawn(court, 0.08);
      const c = cen(court);
      this.treeSpots.push([c[0], c[1]]);
    }
    P.buff.cyl(17, 18, 10, BUFF, cx, 25, cz, 32);                              // central hall drum
    P.red.cyl(18.6, 18.6, 0.5, RED, cx, 30.2, cz, 32);
    P.plain.sphere(16.5, 0xe2d2ad, cx, 30.4, cz, 32, 12, true, 0.55);          // shallow dome
    P.red.cyl(0.8, 1.2, 1.6, RED, cx, 39.8, cz, 8);
    // porches at the named gates
    for (const g of this.d.gates) {
      const dx = g.x - cx, dz = g.z - cz, l = Math.hypot(dx, dz);
      if (l > R + 25 || !/Dwar/.test(g.name) || /Kalam|Shakti|Gyan|Karma/.test(g.name)) continue;
      const ux = dx / l, uz = dz / l, ang = Math.atan2(-ux, -uz);   // box x runs along the tangent (-uz, ux)
      const p: P2 = [cx + ux * (R + 4), cz + uz * (R + 4)];
      for (let i = 0; i < 6; i++) P.red.box(16 - i, 0.5 * (i + 1), 10 - i * 1.2, i % 2 ? RED : DARKRED, p[0] + ux * (3 - i * 0.6), 0.25 * (i + 1), p[1] + uz * (3 - i * 0.6), ang);
      P.buff.box(14, 2.2, 6, BUFF, p[0], 13.6, p[1], ang);
      for (const s of [-5, -1.7, 1.7, 5]) P.buff.cyl(0.6, 0.65, 10, CREAM, p[0] - uz * s + ux * 2, 8.4, p[1] + ux * s + uz * 2, 8);
    }
    this.flush(P, this.group, true);
  }

  /* ================================================================ grounds */
  private buildGrounds(roads: { p: P2[]; w: number; b: 0 | 1 }[], np?: EstateBuilding, op?: EstateBuilding) {
    const P = new Parts();
    const fence = this.d.fence;
    // aprons of sandstone paving round the two Parliament buildings
    if (np) this.paving(this.expand(this.hull(np.outer), 16), 0.045);
    if (op) {
      const c = cen(op.outer);
      const R = Math.max(...op.outer.map((p) => Math.hypot(p[0] - c[0], p[1] - c[1])));
      this.paving(Array.from({ length: 64 }, (_, i) => { const a = (i / 64) * Math.PI * 2; return [c[0] + Math.cos(a) * (R + 9), c[1] + Math.sin(a) * (R + 9)] as P2; }), 0.045);
    }
    // lawns with clipped hedges, flower beds and lamps
    for (const g of this.d.green) {
      if (np && pointInPoly(cen(g)[0], cen(g)[1], np.outer)) continue;
      this.lawn(g, 0.06);
      const hedge = this.expand(g, -0.6);
      P.walls(P.plain, hedge, 0, 0.85, 0.6, HEDGE, [], false);
      const c = cen(g), area = Math.abs(polyArea(g));
      if (area > 1500) {
        for (const s of [-1, 1]) P.plain.box(10, 0.35, 2.2, s > 0 ? 0xd9482b : 0xf2b632, c[0] + s * 4, 0.2, c[1], 0);
      }
    }
    // paths inside the fence: paved, with lamps and benches alongside
    const rnd = mulberry32(21);
    for (const p of this.d.paths) {
      const w = p.k === 'footway' ? 3.2 : p.k === 'service' ? 6 : 0;
      if (!w) continue;
      const pts = p.p.filter((q) => pointInPoly(q[0], q[1], fence));
      if (pts.length < 2) continue;
      this.ribbon(pts, w / 2, 0.05, p.k === 'footway' ? 0xcdb896 : 0x8d8a84);
      let acc = 0;
      for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1], b = pts[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L;
        for (let s = (22 - acc % 22); s < L; s += 22) {
          const side = rnd() < 0.5 ? -1 : 1;
          const x = a[0] + ux * s - uz * (w / 2 + 1) * side, z = a[1] + uz * s + ux * (w / 2 + 1) * side;
          if (this.blocked(x, z)) continue;
          this.lamp(P, x, z);
          if (p.k === 'footway' && rnd() < 0.5) {
            const bx = a[0] + ux * (s + 6) - uz * (w / 2 + 1.2) * side, bz = a[1] + uz * (s + 6) + ux * (w / 2 + 1.2) * side;
            if (!this.blocked(bx, bz)) this.bench(P, bx, bz, Math.atan2(-uz, ux));
          }
        }
        acc += L;
      }
    }
    // lamps round the new Parliament apron
    if (np) {
      const ring = this.expand(this.hull(np.outer), 14);
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i], b = ring[(i + 1) % ring.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        for (let s = 6; s < L - 3; s += 18) { const x = a[0] + (b[0] - a[0]) * s / L, z = a[1] + (b[1] - a[1]) * s / L; if (!this.blocked(x, z)) this.lamp(P, x, z); }
      }
    }
    // the fence: red sandstone base, iron railing, piers; gates where roads and paths cross it
    const gates: { x: number; z: number; w: number }[] = [];
    const segX = (a: P2, b: P2, c: P2, d: P2): P2 | null => {
      const r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]];
      const den = r[0] * s[1] - r[1] * s[0];
      if (Math.abs(den) < 1e-9) return null;
      const t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den, u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
      return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [a[0] + r[0] * t, a[1] + r[1] * t] : null;
    };
    const crossings = (line: P2[], w: number) => {
      for (let i = 1; i < line.length; i++) for (let j = 0; j < fence.length; j++) {
        const x = segX(line[i - 1], line[i], fence[j], fence[(j + 1) % fence.length]);
        if (x && !gates.some((g) => Math.hypot(g.x - x[0], g.z - x[1]) < 12)) gates.push({ x: x[0], z: x[1], w });
      }
    };
    for (const r of roads) if (!r.b) crossings(r.p, r.w + 3);
    for (const p of this.d.paths) crossings(p.p, p.k === 'footway' ? 4 : p.k === 'service' ? 8 : 12);
    const fdoors: Door[] = gates.map((g) => ({ x: g.x, z: g.z, w: g.w, h: 99 }));
    P.walls(P.red, fence, 0, 0.9, 0.5, RED, fdoors);
    P.walls(P.red, fence, 0.9, 1.0, 0.6, BUFF, fdoors, false);
    const rail: number[] = [], railUv: number[] = [];
    let piers = 0;
    for (let i = 0; i < fence.length; i++) {
      const a = fence[i], b = fence[(i + 1) % fence.length];
      const { L, ux, uz, pieces } = cutEdge(a, b, fdoors);
      for (const [s0, s1] of pieces) {
        const p0 = [a[0] + ux * s0, a[1] + uz * s0], p1 = [a[0] + ux * s1, a[1] + uz * s1];
        rail.push(p0[0], 1.0, p0[1], p1[0], 1.0, p1[1], p1[0], 2.5, p1[1], p0[0], 1.0, p0[1], p1[0], 2.5, p1[1], p0[0], 2.5, p0[1]);
        const u0 = s0 / 2, u1 = s1 / 2;
        railUv.push(u0, 0, u1, 0, u1, 1, u0, 0, u1, 1, u0, 1);
        for (let s = s0; s <= s1 + 0.01; s += Math.max(6, (s1 - s0) / Math.max(1, Math.round((s1 - s0) / 7)))) {
          const x = a[0] + ux * s, z = a[1] + uz * s;
          P.buff.box(0.75, 2.9, 0.75, BUFF, x, 1.45, z, Math.atan2(-uz, ux));
          P.red.box(0.95, 0.25, 0.95, RED, x, 3.0, z, Math.atan2(-uz, ux));
          if (piers++ % 4 === 0) { P.dark.box(0.32, 0.5, 0.32, IRON, x, 3.4, z); P.glass.box(0.22, 0.3, 0.22, 0xfff1c4, x, 3.4, z); }
        }
      }
      void L;
    }
    const rg = new THREE.BufferGeometry();
    rg.setAttribute('position', new THREE.Float32BufferAttribute(rail, 3));
    rg.setAttribute('uv', new THREE.Float32BufferAttribute(railUv, 2));
    rg.computeVertexNormals();
    const rm = new THREE.Mesh(rg, new THREE.MeshStandardMaterial({ map: railingTex(), alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.6, metalness: 0.4 }));
    this.group.add(rm);
    for (const g of gates) {    // gate piers with lanterns, a guard cabin and a raised boom
      let bi = 0, bd = Infinity;
      const gate = { x: g.x, z: g.z, w: g.w, nx: 0, nz: 0, ux: 0, uz: 0 };
      this.vehicleGates.push(gate);
      for (let j = 0; j < fence.length; j++) {
        const c = closestOnSeg(g.x, g.z, fence[j][0], fence[j][1], fence[(j + 1) % fence.length][0], fence[(j + 1) % fence.length][1]);
        const d = Math.hypot(c.x - g.x, c.z - g.z); if (d < bd) { bd = d; bi = j; }
      }
      const a = fence[bi], b = fence[(bi + 1) % fence.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L, ang = Math.atan2(-uz, ux);
      const [nx, nz] = edgeNormal(fence, a, b, true);
      Object.assign(gate, { nx, nz, ux, uz });
      for (const s of [-1, 1]) {
        const x = g.x + ux * s * (g.w / 2 + 0.7), z = g.z + uz * s * (g.w / 2 + 0.7);
        P.buff.box(1.3, 4.2, 1.3, BUFF, x, 2.1, z, ang);
        P.red.box(1.6, 0.4, 1.6, RED, x, 4.4, z, ang);
        P.dark.box(0.45, 0.8, 0.45, IRON, x, 5.0, z); P.glass.box(0.32, 0.5, 0.32, 0xfff1c4, x, 5.0, z);
        this.solids.push({ kind: 'circle', x, z, r: 0.8, top: 5.5 });
      }
      if (g.w > 5) {
        const bx = g.x + ux * (g.w / 2 + 3.2) + nx * 3, bz = g.z + uz * (g.w / 2 + 3.2) + nz * 3;
        P.plain.box(2.2, 2.6, 2.2, 0xf2f0ea, bx, 1.3, bz, ang).box(2.6, 0.2, 2.6, 0x5a5f63, bx, 2.7, bz, ang);
        P.glass.box(2.25, 0.9, 1.6, GLASS, bx, 1.6, bz, ang);
        this.solids.push(polySolid(rectPts(bx, bz, ux, uz, 1.2, 1.2), 2.9));
        const px = g.x + ux * (g.w / 2) + nx * 1.2, pz = g.z + uz * (g.w / 2) + nz * 1.2;
        P.plain.box(0.4, 1.1, 0.4, 0x333333, px, 0.55, pz);
        for (let k = 0; k < 6; k++) P.plain.box(0.14, 0.75, 0.14, k % 2 ? 0xd32f2f : 0xffffff, px - ux * 0.2, 1.4 + k * 0.75, pz - uz * 0.2);   // boom, raised
      }
    }
    // trees: real ones from the map, plus avenue rows just inside the fence
    for (const t of this.d.trees) if (!this.blocked(t[0], t[1])) this.treeSpots.push(t);
    for (let i = 0; i < fence.length; i++) {
      const a = fence[i], b = fence[(i + 1) % fence.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const [nx, nz] = edgeNormal(fence, a, b, true);
      for (let s = 6; s < L - 4; s += 13) {
        const x = a[0] + (b[0] - a[0]) * s / L + nx * 7, z = a[1] + (b[1] - a[1]) * s / L + nz * 7;
        if (this.blocked(x, z) || gates.some((g) => Math.hypot(g.x - x, g.z - z) < g.w + 6)) continue;
        if (this.treeSpots.some((t) => Math.hypot(t[0] - x, t[1] - z) < 8)) continue;
        this.treeSpots.push([x, z]);
      }
    }
    // Gandhi statue (seated) and other memorials
    for (const s of this.d.statues) {
      const m = seatedStatue(s.h || 4.9).mesh(new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.6, roughness: 0.45 }));
      m.position.set(s.x, 0, s.z);
      const c = op ? cen(op.outer) : [s.x + 1, s.z] as P2;
      m.rotation.y = Math.atan2(-(s.z - c[1]), s.x - c[0]);    // faces away from the old Parliament
      m.castShadow = true;
      this.group.add(m);
      this.solids.push({ kind: 'circle', x: s.x, z: s.z, r: 2.6, top: 5 });
    }
    this.flush(P, this.group, true);
  }

  /** Something already stands here (building, porch, path edge) - keep props out. */
  private blocked(x: number, z: number) {
    for (const b of this.noBuild) if (pointInPoly(x, z, this.expand(b, 6))) return true;
    for (const s of this.solids) if (s.kind === 'circle' ? Math.hypot(x - s.x, z - s.z) < s.r + 1.5 : x > s.minx - 1 && x < s.maxx + 1 && z > s.minz - 1 && z < s.maxz + 1 && pointInPoly(x, z, s.pts)) return true;
    return false;
  }

  private lamp(P: Parts, x: number, z: number) {
    P.dark.cyl(0.08, 0.13, 4.2, IRON, x, 2.1, z, 6).cyl(0.22, 0.28, 0.45, IRON, x, 0.22, z, 8);
    P.dark.cyl(0.24, 0.14, 0.2, IRON, x, 4.95, z, 6);
    P.glass.box(0.34, 0.55, 0.34, 0xfff1c4, x, 4.6, z);
    this.solids.push({ kind: 'circle', x, z, r: 0.2, top: 5.2 });
  }

  /* ---------------------------------------------------------------- small helpers */
  private expandCache = new Map<P2[], Map<number, P2[]>>();
  /** Offset a polygon outwards (d > 0) or inwards (d < 0) with mitred corners. */
  expand(pts: P2[], d: number): P2[] {
    let m = this.expandCache.get(pts); if (!m) this.expandCache.set(pts, m = new Map());
    const hit = m.get(d); if (hit) return hit;
    const ccw = polyArea(pts) > 0, n = pts.length, out: P2[] = [];
    for (let i = 0; i < n; i++) {
      const p = pts[(i + n - 1) % n], c = pts[i], q = pts[(i + 1) % n];
      const e1 = [c[0] - p[0], c[1] - p[1]], e2 = [q[0] - c[0], q[1] - c[1]];
      const l1 = Math.hypot(e1[0], e1[1]) || 1, l2 = Math.hypot(e2[0], e2[1]) || 1;
      // outward normals for a counter-clockwise polygon in (x, z): (ez, -ex) flipped by orientation
      const s = ccw ? -1 : 1;
      const n1 = [s * e1[1] / l1, -s * e1[0] / l1], n2 = [s * e2[1] / l2, -s * e2[0] / l2];
      let bx = n1[0] + n2[0], bz = n1[1] + n2[1];
      const bl = Math.hypot(bx, bz) || 1; bx /= bl; bz /= bl;
      const cos = Math.max(0.35, bx * n1[0] + bz * n1[1]);
      out.push([c[0] + (bx * d) / cos, c[1] + (bz * d) / cos]);
    }
    // make sure "outwards" really grew the polygon (orientation conventions differ)
    if ((Math.abs(polyArea(out)) - Math.abs(polyArea(pts))) * d < 0) {
      const fix = out.map((o, i) => [2 * pts[i][0] - o[0], 2 * pts[i][1] - o[1]] as P2);
      m.set(d, fix); return fix;
    }
    m.set(d, out);
    return out;
  }
  /** Convex hull (for aprons). */
  private hull(pts: P2[]): P2[] {
    const p = [...pts].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o: P2, a: P2, b: P2) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo: P2[] = [], up: P2[] = [];
    for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
    for (const q of p.reverse()) { while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
    return lo.slice(0, -1).concat(up.slice(0, -1));
  }

  private lawnB = new Builder(); private paveB = new Builder(); private pathB = new Builder();
  private lawn(pts: P2[], y: number) { this.lawnB.add(flat(pts, [], y, true), LAWN); }
  private paving(pts: P2[], y: number) { this.paveB.add(flat(pts, [], y, true), 0xd8c6a4); }
  private ribbon(pts: P2[], hw: number, y: number, color: number) {
    const out: number[] = [];
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const nx = -(b[1] - a[1]) / L * hw, nz = (b[0] - a[0]) / L * hw;
      const p0 = [a[0] + nx, y, a[1] + nz], p1 = [b[0] + nx, y, b[1] + nz], p2 = [b[0] - nx, y, b[1] - nz], p3 = [a[0] - nx, y, a[1] - nz];
      triFacing(out, p0, p1, p2, 0, 1, 0); triFacing(out, p0, p2, p3, 0, 1, 0);
    }
    this.pathB.tris(out, color);
  }
  private floors: { pts: P2[]; tex: THREE.Texture; tile: number }[] = [];
  private floor(pts: P2[], tex: THREE.Texture, tile: number) { this.floors.push({ pts, tex, tile }); }
  /** Textured flat (ceiling art, not tiled: one picture spread over `size` metres, centred on c). */
  private texFlat(pts: P2[], y: number, tex: THREE.Texture, size: number, c: P2, up: boolean) {
    const g = flat(pts, [], y, up);
    const pos = g.attributes.position as THREE.BufferAttribute, uv = new Float32Array(pos.count * 2);
    for (let i = 0; i < pos.count; i++) { uv[i * 2] = (pos.getX(i) - c[0]) / size + 0.5; uv[i * 2 + 1] = (pos.getZ(i) - c[1]) / size + 0.5; }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, metalness: 0.25, side: THREE.DoubleSide }));
    this.interior.add(m);
  }

  private mats?: Record<string, THREE.Material>;
  private flush(P: Parts, into: THREE.Group, shadow: boolean) {
    this.mats ??= {
      red: triMat({ tex: 'redstone', scale: 0.5, vertexColors: true, roughness: 0.9, boost: 1.7 }),
      buff: triMat({ tex: 'buffstone', scale: 0.3, vertexColors: true, roughness: 0.9, boost: 2.25 }),
      roof: triMat({ tex: 'plaster', scale: 0.12, vertexColors: true, roughness: 0.95, boost: 1.25 }),
      glass: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.12, metalness: 0.7 }),
      // interiors: lit as if by warm lamps (a touch of emissive) + stronger sky light
      plain: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, emissive: 0x3b2f20, envMapIntensity: 1.9 }),
      dark: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.15, emissive: 0x1c140c, envMapIntensity: 1.8 }),
      lawn: triMat({ tex: 'grass', scale: 0.2, vertexColors: true, planar: true, boost: 1.05, offset: 1 }),
      pave: triMat({ tex: 'pave', scale: 0.35, vertexColors: true, planar: true, boost: 1.4, offset: 1 }),
      path: triMat({ tex: 'pave', scale: 0.5, vertexColors: true, planar: true, boost: 1.3, offset: 2 }),
    };
    const M = this.mats;
    (M.buff as THREE.MeshStandardMaterial).emissive?.setHex(0x241a10);   // sandstone glows warm under the lamps indoors
    const add = (b: Builder, m: THREE.Material, cast = shadow) => {
      if (!b.parts.length) return;
      const mesh = b.mesh(m); mesh.castShadow = cast; mesh.receiveShadow = true; into.add(mesh);
    };
    add(P.red, M.red); add(P.buff, M.buff); add(P.roof, M.roof, false); add(P.glass, M.glass, false); add(P.plain, M.plain); add(P.dark, M.dark);
    add(this.lawnB, M.lawn, false); add(this.paveB, M.pave, false); add(this.pathB, M.path, false);
    if (this.jaliQuads.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(this.jaliQuads, 3));
      const uv: number[] = [];
      for (let i = 0; i < this.jaliQuads.length; i += 3) {
        const x = this.jaliQuads[i], y = this.jaliQuads[i + 1], z = this.jaliQuads[i + 2];
        uv.push((x + z) / 1.2, y / 1.2);
      }
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      g.computeVertexNormals();
      into.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: jaliTex(), roughness: 0.9 })));
      this.jaliQuads = [];
    }
    if (this.lights.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(this.lights, 3));
      this.interior.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xfff3da, side: THREE.DoubleSide })));
      this.lights = [];
    }
    for (const f of this.floors) {
      const g = flat(f.pts, [], 0.13, true);
      const pos = g.attributes.position as THREE.BufferAttribute, uv = new Float32Array(pos.count * 2);
      for (let i = 0; i < pos.count; i++) { uv[i * 2] = pos.getX(i) / f.tile; uv[i * 2 + 1] = pos.getZ(i) / f.tile; }
      g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
      const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: f.tex, roughness: f.tex === marbleTex() ? 0.3 : 0.95, emissive: 0x1e1810, envMapIntensity: 1.6, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -12 }));
      m.receiveShadow = true;
      this.interior.add(m);
    }
    this.floors = [];
    this.solids.push(...P.solids);
    P.solids = [];
  }

  /** Per frame: pendulum swing (slowly turning plane) and the flag. */
  update(t: number) {
    const sw = Math.sin(t * (2 * Math.PI / 9.4)) * 0.06;    // ~9.4 s period for a 27 m wire
    this.pendulum.rotation.set(0, t * 0.02, 0);
    this.pendulum.rotateZ(sw);
    if (this.flagMesh && this.flagBase) {
      const pos = this.flagMesh.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pos.count; i++) {
        const x = this.flagBase[i * 3];
        pos.setZ(i, Math.sin(x * 1.1 - t * 4.2) * 0.22 * (x / 6));
      }
      pos.needsUpdate = true;
    }
  }
}

/** Seed for anything that should look the same every run. */
export const estateHash = hash2;


/**
 * The fence must stand beside the roads that run along it, never on them (the compact map moved the estate next to
 * Raisina Road and the old outline overlapped the carriageway). Every fence point closer to such a road than half
 * its width plus a 3.8 m footpath is pushed straight away from the road. Roads that cross the fence (gates) are
 * left alone.
 */
function clearOfRoads(fence: P2[], roads: { p: P2[]; w: number; b: 0 | 1; d?: 0 | 1 }[]): P2[] {
  let minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
  for (const [x, z] of fence) { minx = Math.min(minx, x); maxx = Math.max(maxx, x); minz = Math.min(minz, z); maxz = Math.max(maxz, z); }
  const segs: { ax: number; az: number; bx: number; bz: number; need: number }[] = [];
  for (const r of roads) {
    if (r.b || r.d === 0 || r.w < 5) continue;
    for (let i = 0; i + 1 < r.p.length; i++) {
      const a = r.p[i], b = r.p[i + 1];
      if (Math.max(a[0], b[0]) < minx - 40 || Math.min(a[0], b[0]) > maxx + 40 || Math.max(a[1], b[1]) < minz - 40 || Math.min(a[1], b[1]) > maxz + 40) continue;
      if (pointInPoly(a[0], a[1], fence) || pointInPoly(b[0], b[1], fence)) continue;   // goes in through a gate
      segs.push({ ax: a[0], az: a[1], bx: b[0], bz: b[1], need: r.w / 2 + 3.8 });   // kerb + 3.8 m footpath
    }
  }
  if (!segs.length) return fence;
  // points every 3 m so a long straight side can bend round the kerb
  const pts: P2[] = [];
  for (let i = 0; i < fence.length; i++) {
    const a = fence[i], b = fence[(i + 1) % fence.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const n = Math.max(1, Math.ceil(L / 3));
    for (let k = 0; k < n; k++) pts.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  let moved = false;
  for (let it = 0; it < 3; it++) for (const p of pts) for (const s of segs) {
    const c = closestOnSeg(p[0], p[1], s.ax, s.az, s.bx, s.bz);
    const dx = p[0] - c.x, dz = p[1] - c.z, d = Math.hypot(dx, dz);
    if (d >= s.need || d < 1e-3) continue;
    p[0] = c.x + (dx / d) * s.need; p[1] = c.z + (dz / d) * s.need; moved = true;
  }
  if (!moved) return fence;
  // drop points on a straight run again (fewer wall pieces)
  const out: P2[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = out.length ? out[out.length - 1] : pts[pts.length - 1], b = pts[i], c = pts[(i + 1) % pts.length];
    const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const L = Math.hypot(c[0] - a[0], c[1] - a[1]) || 1;
    if (Math.abs(cross) / L > 0.08) out.push(b);
  }
  return out.length > 2 ? out : pts;
}
