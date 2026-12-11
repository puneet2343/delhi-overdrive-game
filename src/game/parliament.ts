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
import { FlagSet, Garden, checkpoint, footCheck, signBoard, signMat } from './estateProps';
import { planWings, buildWing, wingCuts, wingDebug, officeSpan, type Wing } from './wings';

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

let tricolourCache: THREE.Texture | null = null;
function tricolourTex() {
  if (tricolourCache) return tricolourCache;
  const c = document.createElement('canvas'); c.width = 192; c.height = 128;
  const t = c.getContext('2d')!;
  t.fillStyle = '#ff9933'; t.fillRect(0, 0, 192, 43); t.fillStyle = '#ffffff'; t.fillRect(0, 43, 192, 42); t.fillStyle = '#138808'; t.fillRect(0, 85, 192, 43);
  t.strokeStyle = '#000080'; t.lineWidth = 2; t.beginPath(); t.arc(96, 64, 17, 0, Math.PI * 2); t.stroke();
  for (let k = 0; k < 24; k++) { const a = (k / 24) * Math.PI * 2; t.beginPath(); t.moveTo(96, 64); t.lineTo(96 + Math.cos(a) * 17, 64 + Math.sin(a) * 17); t.lineWidth = 1; t.stroke(); }
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  return (tricolourCache = tex);
}
/** an oil landscape for an office wall: the Himalaya at dawn, a river, fields, a small temple */
function paintingTex(seed: number) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 320;
  const t = c.getContext('2d')!, rnd = mulberry32(100 + seed);
  const sky = t.createLinearGradient(0, 0, 0, 200);
  const tones = [['#f3c98b', '#a9c4d8'], ['#f0b27a', '#c9d6e3'], ['#e9d3a8', '#9fb7cc']][seed % 3];
  sky.addColorStop(0, tones[1]); sky.addColorStop(1, tones[0]); t.fillStyle = sky; t.fillRect(0, 0, 512, 320);
  const ridge = (y: number, amp: number, col: string, snow: boolean) => {
    t.beginPath(); t.moveTo(0, 320);
    const pts: [number, number][] = [];
    for (let x = 0; x <= 512; x += 16) pts.push([x, y - Math.abs(Math.sin(x * 0.013 + seed) * amp) - rnd() * amp * 0.35]);
    for (const p of pts) t.lineTo(p[0], p[1]);
    t.lineTo(512, 320); t.closePath(); t.fillStyle = col; t.fill();
    if (snow) { t.fillStyle = 'rgba(250,250,252,0.85)'; for (const p of pts) if (p[1] < y - amp * 0.6) { t.beginPath(); t.moveTo(p[0] - 14, p[1] + 16); t.lineTo(p[0], p[1]); t.lineTo(p[0] + 14, p[1] + 16); t.fill(); } }
  };
  ridge(170, 90, '#7f8fa6', true); ridge(205, 45, '#5d7a5a', false); ridge(238, 25, '#4b6b3e', false);
  t.fillStyle = '#9fc0cf'; t.beginPath(); t.moveTo(180, 320); t.bezierCurveTo(230, 280, 300, 262, 330, 240); t.lineTo(345, 240); t.bezierCurveTo(320, 270, 300, 300, 290, 320); t.fill();
  t.fillStyle = '#c9b48a'; t.fillRect(392, 212, 26, 20); t.beginPath(); t.moveTo(388, 212); t.lineTo(405, 182); t.lineTo(422, 212); t.fill();
  t.fillStyle = '#d64a2a'; t.fillRect(404, 172, 2, 10);
  for (let i = 0; i < 2600; i++) { t.fillStyle = `rgba(${rnd() < 0.5 ? '255,255,255' : '0,0,0'},${0.03 + rnd() * 0.04})`; t.fillRect(rnd() * 512, rnd() * 320, 2 + rnd() * 5, 1 + rnd() * 2); }
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  return tex;
}
function namePlate(hi: string, en: string) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 196;
  const t = c.getContext('2d')!;
  const g = t.createLinearGradient(0, 0, 0, 196); g.addColorStop(0, '#d9b45a'); g.addColorStop(0.5, '#f0d68a'); g.addColorStop(1, '#b8913e');
  t.fillStyle = g; t.fillRect(0, 0, 512, 196);
  t.strokeStyle = '#6b4a14'; t.lineWidth = 6; t.strokeRect(8, 8, 496, 180);
  t.fillStyle = '#2b1d08'; t.textAlign = 'center';
  t.font = 'bold 44px "Nirmala UI", "Noto Sans Devanagari", "Mangal", sans-serif'; t.fillText(hi, 256, 82);
  t.font = 'bold 30px Georgia, serif'; t.fillText(en.toUpperCase(), 256, 140, 470);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  return tex;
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
  /** ministers' offices off the foyers: room centre, u along the foyer, n from the foyer into the room, the
      minister's chair spot (+ facing), a staffer's spot, visitors' spots, the doorway (foyer side) and the title */
  offices: { c: P2; u: P2; n: P2; seat: P2; face: number; staff: P2; visit: P2[]; door: P2; title: string }[] = [];
  /** the media point by the Makar Dwar: the microphones, where the speaker stands, reporters and cameras */
  media: { mic: P2; dx: number; dz: number; speaker: P2; reporters: { x: number; z: number; h: number }[]; cams: { x: number; z: number; h: number }[] } | null = null;
  /** the galleries of both Houses: seat tops, facing; press = the press gallery above the chair */
  galleries: { x: number; y: number; z: number; fx: number; fz: number; press: boolean }[] = [];
  /** corridors and rooms opened in the office ring (wings.ts) */
  wings: Wing[] = [];
  /** places the staff of the Secretariat walk between, inside the building */
  staffSpots: { p: P2; kind: 'foyer' | 'hall' | 'lobby' | 'office' }[] = [];
  /** Areas where the generic city builder must not put buildings / random trees. */
  noBuild: P2[][] = [];
  noTrees: P2[][] = [];
  treeSpots: P2[] = [];
  outlines: P2[][] = [];     // for the minimap
  private pendulum = new THREE.Group();
  private pendTop = new THREE.Vector3();
  private flagMesh: THREE.Mesh | null = null;
  /** rows of national flags (one instanced mesh, waving in the shader) and the garden beds / clipped shrubs */
  private flags = new FlagSet();
  /** parking bays along the estate's service roads (centre, car heading): official cars are parked here (assembly.ts) */
  parkSpots: { x: number; z: number; h: number }[] = [];
  private garden = new Garden();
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
    const offs = this.officeRooms(foyers, outer, zone);
    const wings = planWings(foyers, outer, zone);
    this.wings.push(...wings);
    (this as unknown as { wingDebug: string[] }).wingDebug = wingDebug;

    // ---------- office ring: walls, facades, roof, collision
    const fac: number[] = [], facIn: number[] = [];
    P.facade(fac, outer, 0, H, false, foyerDoorsOut);
    P.facade(facIn, zone, 0, H, true, foyerDoorsIn);
    P.buff.tris(fac, BUFF).tris(facIn, BUFF);
    P.roof.add(this.roofFlat(outer, [zone], H, true), 0xe4dccb);
    // the solid stands where the stone does: the plinth, bands and piers stand ~0.25 m proud of the outline
    ringSolids(this.expand(outer, 0.25), [this.expand(zone, -0.25)], [...foyers.map((f) => f.rect), ...offs.map((o) => o.cut), ...wings.flatMap(wingCuts)], P.solids);
    this.facadeDetail(P, outer, false, H, foyerDoorsOut);
    this.facadeDetail(P, zone, true, H, foyerDoorsIn, true);
    foyers.forEach((f, fi) => {
      const L = Math.hypot(f.f[0] - f.a[0], f.f[1] - f.a[1]);
      const ring: P2[] = rectPts((f.f[0] + f.a[0]) / 2, (f.f[1] + f.a[1]) / 2, f.dir[0], f.dir[1], L / 2, f.w / 2);
      // side walls only (the two long edges): edges 1 and 3 of rectPts run along the normal, 0 and 2 along u;
      // the office doors are cut into them
      const dd = (s: number): Door[] => [...offs.filter((o) => o.fi === fi && o.s === s).map((o) => ({ x: o.door[0], z: o.door[1], w: 1.5, h: 2.7 })),
        ...wings.filter((w) => w.fi === fi && w.s === s).map((w) => ({ x: w.mouth[0], z: w.mouth[1], w: 3.3, h: 3.3 }))];
      P.walls(P.buff, [ring[0], ring[1]], 0, 7.5, 0.8, 0xf3e2c0, dd(-1), true, false);
      P.walls(P.buff, [ring[2], ring[3]], 0, 7.5, 0.8, 0xf3e2c0, dd(1), true, false);
      this.staffSpots.push({ p: [f.f[0] - f.dir[0] * 3, f.f[1] - f.dir[1] * 3], kind: 'foyer' }, { p: [f.a[0] - f.dir[0] * 5, f.a[1] - f.dir[1] * 5], kind: 'hall' });
      // inner end wall with the arm-width door; outer end open
      P.walls(P.plain, [ring[3], ring[0]], 0, 7.5, 0.8, CREAM, [{ x: f.a[0], z: f.a[1], w: 5.2, h: 6 }], true, false);
      P.plain.add(flat(ring, [], 7.5, false), 0xf4eee2);
      this.floor(ring, marbleTex(), 4);
      this.addCeiling(ring, 7.5);
      this.lightStrips(f.a, f.f, 7.4);
    });
    offs.forEach((o, i) => this.office(P, o, i));
    const host = { P, interior: this.interior, floor: (p: P2[], t: THREE.Texture, k: number) => this.floor(p, t, k),
      ceil: (p: P2[], y: number) => { P.plain.add(flat(p, [], y, false), 0xf6f1e6); this.addCeiling(p, y); },
      light: (a: P2, b: P2, y: number) => this.lightStrips(a, b, y), painting: paintingTex, plate: namePlate, tricolour: tricolourTex, marble: marbleTex, carpet: carpetTex };
    wings.forEach((w, i) => { buildWing(host, w, i); for (const p of w.spots) this.staffSpots.push({ p, kind: 'hall' }); });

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
    const makar = this.porches.filter((p) => !p.big).sort((p, q) => p.dx - q.dx)[0];
    if (makar) this.mediaPoint(P, makar);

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
      this.staffSpots.push({ p: c, kind: 'lobby' });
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
        void quad;
        // windows set deep in the stone: glass (bronze mullions, sky reflection, curtains or lamplight inside)
        // with a buff sandstone surround: jambs, sill and lintel standing proud of the wall
        const opening = (y0: number, y1: number, half: number, depth: number) => {
          const g0 = at(s - half, depth + 0.01), g1 = at(s + half, depth + 0.01);
          const cell = Math.floor(this.winSeed() * 4), cu = (cell % 2) * 0.5, cv = Math.floor(cell / 2) * 0.5;
          this.winPos.push(g0[0], y0, g0[1], g1[0], y0, g1[1], g1[0], y1, g1[1], g0[0], y0, g0[1], g1[0], y1, g1[1], g0[0], y1, g0[1]);
          this.winUv.push(cu, cv, cu + 0.5, cv, cu + 0.5, cv + 0.5, cu, cv, cu + 0.5, cv + 0.5, cu, cv + 0.5);
          this.winN.push(nx, nz);
          const fo = 0.25 + 0.16;   // frame stands proud of the wall line
          for (const sd of [-1, 1]) { const j = at(s + sd * (half + 0.13), fo / 2); P.buff.box(0.26, y1 - y0 + 0.2, fo, CREAM, j[0], (y0 + y1) / 2, j[1], ang); }
          const sl = at(s, fo / 2 + 0.05); P.buff.box(half * 2 + 0.6, 0.16, fo + 0.1, CREAM, sl[0], y0 - 0.08, sl[1], ang);
          const ln = at(s, fo / 2); P.buff.box(half * 2 + 0.52, 0.28, fo, CREAM, ln[0], y1 + 0.14, ln[1], ang);
          if (!inner) { const rv = at(s, 0.13); P.red.box(half * 2, 0.06, 0.26, DARKRED, rv[0], y0 + 0.03, rv[1], ang); }
        };
        opening(1.8, 5.0, ww * 0.6, 0.25);                                                     // ground-floor openings
        for (const y of [6.8, 10.6]) opening(y, y + 3.0, ww / 2, 0.03);                        // upper windows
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
  private winPos: number[] = []; private winUv: number[] = []; private winN: number[] = [];
  private wSeed = 7;
  private winSeed() { this.wSeed = (this.wSeed * 16807) % 2147483647; return this.wSeed / 2147483647; }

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
    // the upper walls in panels: pilasters (a shade lighter than the wall) with gilt capitals and bases, every ~4.5 m
    {
      const pil = new THREE.Color(wall).lerp(new THREE.Color(0xf2e8d0), 0.28).getHex(), inn = this.expand(room, -0.5);
      inn.forEach((a, i) => {
        const b = inn[(i + 1) % inn.length], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (L < 3) return;
        const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L, ang = Math.atan2(-uz, ux), n = Math.max(1, Math.round(L / 4.5));
        for (let k = 0; k <= n; k++) {
          const t = Math.min(L - 0.3, Math.max(0.3, (k / n) * L)), x = a[0] + ux * t, z = a[1] + uz * t;
          P.dark.box(0.42, 4.1, 0.1, pil, x, 5.3, z, ang);
          P.dark.box(0.56, 0.16, 0.16, GOLD, x, 7.38, z, ang);
          P.dark.box(0.52, 0.14, 0.14, GOLD, x, 3.32, z, ang);
        }
        // a band of gilt-edged panels above the top moulding, up to the ceiling
        for (let k = 0; k < n; k++) {
          const t = ((k + 0.5) / n) * L, x = a[0] + ux * t, z = a[1] + uz * t, w = (L / n) - 0.9;
          if (w < 1) continue;
          P.dark.box(w, 0.05, 0.06, GOLD, x, 8.6, z, ang); P.dark.box(w, 0.05, 0.06, GOLD, x, 12.6, z, ang);
        }
      });
    }
    this.floor(room, carpetTex(lok ? '#2f6f63' : '#8a2633', lok ? '#d8c27a' : '#e0b45c'), 3);
    const rb = bb(room), size = Math.max(rb.maxx - rb.minx, rb.maxz - rb.minz) * 1.1, rc = cen(room);
    this.texFlat(room, ceilY, lok ? peacockCeiling() : lotusCeiling(), size, rc, false);
    P.roof.add(this.roofFlat(room, [], 15.4, true), 0xe4dccb);
    const top: number[] = []; P.facade(top, room, ceilY, 15.4, false); P.buff.tris(top, BUFF);
    this.addCeiling(room, ceilY);
    // seats: rows on arcs around S, rising in tiers
    const seatB = new Builder();
    seatB.box(0.55, 0.12, 0.5, seatCol, 0, 0.45, 0).box(0.1, 0.65, 0.5, seatCol, -0.27, 0.8, 0).box(0.4, 0.06, 0.52, 0x3b2716, 0.45, 0.78, 0).box(0.06, 0.4, 0.5, 0x3b2716, 0.62, 0.55, 0)
      .box(0.48, 0.04, 0.46, new THREE.Color(seatCol).multiplyScalar(0.8).getHex(), -0.02, 0.53, 0)          // the cushion, a shade darker
      .box(0.03, 0.12, 0.5, new THREE.Color(seatCol).multiplyScalar(0.75).getHex(), -0.27, 1.17, 0)         // rolled top of the back
      .box(0.3, 0.003, 0.4, lok ? 0x1f4d3f : 0x5a1a22, 0.45, 0.8115, 0);                                     // leather inlay on the desk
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
    const seats = new THREE.InstancedMesh(seatGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55 }), mats.length);   // leather and polished teak
    mats.forEach((m, i) => seats.setMatrixAt(i, m));
    const tierMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: lok ? 0x2a5c53 : 0x6e2229, roughness: 0.9 }), Math.max(1, tiers.length));
    tiers.forEach((m, i) => tierMesh.setMatrixAt(i, m));
    tierMesh.count = tiers.length;
    seats.receiveShadow = tierMesh.receiveShadow = true;
    // seats, tiers and desk kit of this House are drawn only from inside it or near its doors (walls and a roof
    // hide them from everywhere else), the same rule the seated members follow
    const furn = new THREE.Group(), fc = cen(room);
    this.chamberFurniture.push({ room, x: fc[0], z: fc[1], group: furn });
    this.interior.add(furn);
    furn.add(seats, tierMesh);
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
      furn.add(im);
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
    // the press gallery, above and behind the chair as in both Houses: a balcony along the flat wall, two rows
    {
      const el = 17, y0 = 10.6, pm: P2 = [M[0] + nx * 1.9, M[1] + nz * 1.9];
      P.dark.box(el, 0.45, 3.6, WOOD, pm[0], y0, pm[1], ang);
      P.dark.box(el + 0.3, 1.55, 0.18, WOOD, pm[0] + nx * 1.8, y0 + 0.2, pm[1] + nz * 1.8, ang);          // carved front
      P.dark.box(el + 0.4, 0.12, 0.3, GOLD, pm[0] + nx * 1.8, y0 + 1.0, pm[1] + nz * 1.8, ang);           // brass rail
      P.dark.box(el + 0.3, 0.1, 0.22, GOLD, pm[0] + nx * 1.85, y0 - 0.5, pm[1] + nz * 1.85, ang);
      for (let k = 0; k <= 6; k++) {   // corbels under the balcony
        const t = -el / 2 + 0.4 + k * ((el - 0.8) / 6), cx = pm[0] + ux * t + nx * 1.0, cz = pm[1] + uz * t + nz * 1.0;
        P.dark.box(0.35, 0.9, 1.6, 0x4a2c16, cx, y0 - 0.65, cz, ang);
      }
      P.dark.box(el, 0.35, 1.3, WOOD, pm[0] - nx * 0.9, y0 + 0.4, pm[1] - nz * 0.9, ang);   // the back row is raised
      for (let r = 0; r < 2; r++) for (let k = 0; k < 15; k++) {
        const t = -7.4 + k * (14.8 / 14), q = r ? -0.9 : 0.55, yy = y0 + 0.22 + (r ? 0.35 : 0);
        const x = pm[0] + ux * t + nx * q, z = pm[1] + uz * t + nz * q;
        P.dark.box(0.5, 0.45, 0.5, seatCol, x, yy + 0.22, z, ang);
        this.galleries.push({ x, y: yy + 0.45, z, fx: nx, fz: nz, press: true });
      }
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
        this.galleries.push({ x: m[0] + (b[0] - a[0]) * t - gx * 0.3, y: 8.15, z: m[1] + (b[1] - a[1]) * t - gz * 0.3, fx: gx, fz: gz, press: false });
      }
    }
    // ceiling light ring
    const lr: number[] = []; P.facade(lr, this.expand(room, -0.5), ceilY - 0.6, ceilY - 0.35, true);
    this.lights.push(...lr);
  }
  private lights: number[] = [];

  /** two offices either side of each foyer, where the office ring is deep enough (cut out of its solid block) */
  private officeRooms(foyers: { a: P2; f: P2; dir: P2; w: number }[], outer: P2[], zone: P2[]) {
    const TITLES = [['Minister of Parliamentary Affairs', 'संसदीय कार्य मंत्री'], ['Leader of the Opposition', 'विपक्ष के नेता'],
      ['Minister of Finance', 'वित्त मंत्री'], ['Minister of Home Affairs', 'गृह मंत्री'], ['Minister of External Affairs', 'विदेश मंत्री'],
      ['Minister of Defence', 'रक्षा मंत्री'], ['Minister of Law and Justice', 'विधि एवं न्याय मंत्री'], ['Minister of Railways', 'रेल मंत्री']];
    const out: { fi: number; s: number; c: P2; u: P2; n: P2; Lo: number; D: number; door: P2; cut: P2[]; title: string[] }[] = [];
    foyers.forEach((f, fi) => {
      const L = Math.hypot(f.f[0] - f.a[0], f.f[1] - f.a[1]);
      const [t0, t1] = officeSpan(L), Lo = Math.min(t1 - t0, L - 3.5), D = 6.5;
      if (Lo < 6) return;
      // the office keeps the inner end of the foyer side; the corridor to the committee rooms etc. runs past it
      const tO = t0 + Lo / 2;
      const mid: P2 = [(f.f[0] + f.a[0]) / 2 + f.dir[0] * tO, (f.f[1] + f.a[1]) / 2 + f.dir[1] * tO], nx = -f.dir[1], nz = f.dir[0];
      for (const s of [-1, 1]) {
        const off = f.w / 2 + 0.4 + D / 2, c: P2 = [mid[0] + nx * s * off, mid[1] + nz * s * off];
        const probe = rectPts(c[0], c[1], f.dir[0], f.dir[1], Lo / 2 + 0.8, D / 2 + 0.8);
        if (!probe.every((p) => pointInPoly(p[0], p[1], outer) && !pointInPoly(p[0], p[1], zone))) continue;
        const t = -(Lo / 2 - 1.5);
        const door: P2 = [mid[0] + f.dir[0] * t + nx * s * (f.w / 2), mid[1] + f.dir[1] * t + nz * s * (f.w / 2)];
        out.push({ fi, s, c, u: f.dir, n: [nx * s, nz * s], Lo, D, door, cut: rectPts(c[0], c[1], f.dir[0], f.dir[1], Lo / 2, D / 2 + 0.45), title: TITLES[out.length % TITLES.length] });
      }
    });
    return out;
  }

  /** A minister's office: panelled walls, carpet, desk and high-backed chair, flag, bookcase, sofa set, a painting,
      and a brass nameplate on the foyer wall by the door. */
  private office(P: Parts, o: { s: number; c: P2; u: P2; n: P2; Lo: number; D: number; door: P2; title: string[] }, idx: number) {
    const { c, u, n, Lo, D } = o;
    const at = (t: number, q: number): P2 => [c[0] + u[0] * t + n[0] * q, c[1] + u[1] * t + n[1] * q];
    const angU = Math.atan2(-u[1], u[0]), angN = Math.atan2(-n[1], n[0]);
    const rect = rectPts(c[0], c[1], u[0], u[1], Lo / 2, D / 2);
    // rectPts: corners 0,1 on the -normal side; the normal of rectPts is (-u.z, u.x) = n*s, so the foyer side is
    // the -normal edge (0-1) when s = +1 and the +normal edge (2-3) when s = -1
    const open: P2[] = o.s > 0 ? [rect[1], rect[2], rect[3], rect[0]] : [rect[3], rect[0], rect[1], rect[2]];
    P.walls(P.plain, open, 0, 3.6, 0.3, 0xefe4cf, [], true, false);
    P.walls(P.dark, open, 0.13, 1.15, 0.36, WOOD, [], false, false);          // teak dado
    P.walls(P.dark, open, 3.3, 3.6, 0.36, 0x8a6a44, [], false, false);         // cornice
    // the foyer wall seen from inside: plastered and panelled like the others (the stone face stays in the foyer)
    const fe: P2[] = (o.s > 0 ? [rect[0], rect[1]] : [rect[2], rect[3]]).map((p) => [p[0] + n[0] * 0.07, p[1] + n[1] * 0.07] as P2);
    const dr: Door[] = [{ x: o.door[0], z: o.door[1], w: 1.5, h: 2.7 }];
    P.walls(P.plain, fe, 0, 3.6, 0.1, 0xefe4cf, dr, false, false);
    P.walls(P.dark, fe, 0.13, 1.15, 0.16, WOOD, dr, false, false);
    P.walls(P.dark, fe, 3.3, 3.6, 0.16, 0x8a6a44, dr, false, false);
    this.floor(rect, carpetTex(['#5b2328', '#1f4a45', '#3a3358'][idx % 3], '#c9a24e'), 3);
    P.plain.add(flat(rect, [], 3.6, false), 0xf6f1e6);
    this.addCeiling(rect, 3.6);
    this.lightStrips(at(-Lo / 2 + 1, 0), at(Lo / 2 - 1, 0), 3.55);
    // doorway: teak architrave on the room side
    const dIn: P2 = [o.door[0] + n[0] * 0.42, o.door[1] + n[1] * 0.42];
    for (const sd of [-0.8, 0.8]) P.dark.box(0.12, 2.75, 0.14, WOOD, dIn[0] + u[0] * sd, 0.13 + 1.37, dIn[1] + u[1] * sd, angU);
    P.dark.box(1.75, 0.14, 0.14, WOOD, dIn[0], 2.85, dIn[1], angU);
    // desk, chair, visitors' chairs
    const dk = at(0.7, 1.35);
    P.dark.box(2.3, 0.07, 1.05, 0x4a2c16, dk[0], 0.86, dk[1], angU);
    for (const sd of [-0.85, 0.85]) { const p = at(0.7 + sd, 1.35); P.dark.box(0.5, 0.7, 0.95, WOOD, p[0], 0.48, p[1], angU); }
    const fr = at(0.7, 0.88); P.dark.box(1.3, 0.55, 0.05, WOOD, fr[0], 0.55, fr[1], angU);
    P.solids.push(polySolid(rectPts(dk[0], dk[1], u[0], u[1], 1.2, 0.55), 0.9));
    const ch = at(0.7, 2.2);
    P.dark.box(0.62, 0.14, 0.6, 0x2a1a12, ch[0], 0.62, ch[1], angU);
    const cb = at(0.7, 2.5); P.dark.box(0.66, 1.25, 0.14, 0x2a1a12, cb[0], 1.28, cb[1], angU);
    P.dark.cyl(0.04, 0.04, 0.42, 0x222222, ch[0], 0.34, ch[1], 6);
    for (const sd of [-0.75, 0.75]) {
      const v = at(0.7 + sd, 0.15); P.dark.box(0.52, 0.1, 0.5, 0x6d1f2a, v[0], 0.58, v[1], angU);
      const vb = at(0.7 + sd, -0.08); P.dark.box(0.52, 0.6, 0.08, 0x6d1f2a, vb[0], 0.9, vb[1], angU);
      for (const lx of [-0.2, 0.2]) for (const lz of [-0.2, 0.2]) { const l = at(0.7 + sd + lx, 0.15 + lz); P.dark.box(0.04, 0.48, 0.04, 0x3b2716, l[0], 0.37, l[1]); }
    }
    // on the desk: monitor (facing the chair), files, nameplate, telephone, a desk flag
    const mo = at(1.35, 1.55); P.dark.box(0.55, 0.36, 0.04, 0x15181c, mo[0], 1.13, mo[1], angU + 0.35);
    P.dark.box(0.32, 0.12, 0.42, 0xd9cfb5, dk[0] - u[0] * 0.5, 0.96, dk[1] - u[1] * 0.5, angU + 0.1);
    P.dark.box(0.3, 0.05, 0.4, 0x7a2430, dk[0] - u[0] * 0.15, 0.92, dk[1] - u[1] * 0.15, angU - 0.2);
    const np = at(0.7, 1.0); P.dark.box(0.45, 0.1, 0.04, GOLD, np[0], 0.95, np[1], angU);
    const ph = at(1.6, 1.25); P.dark.box(0.2, 0.08, 0.22, 0x1b1b1b, ph[0], 0.94, ph[1], angU);
    const df = at(-0.2, 1.05); P.dark.cyl(0.008, 0.008, 0.35, 0xdddddd, df[0], 1.07, df[1], 4);
    // the tricolour on a stand behind the chair
    const fs = at(-0.9, 2.75);
    P.dark.cyl(0.11, 0.14, 0.06, 0x8a6a2a, fs[0], 0.16, fs[1], 10);
    P.plain.cyl(0.02, 0.02, 2.3, 0xd9c27a, fs[0], 1.28, fs[1], 6);
    const fl = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.6), new THREE.MeshStandardMaterial({ map: tricolourTex(), side: THREE.DoubleSide, roughness: 0.8 }));
    fl.position.set(fs[0] + u[0] * 0.46, 2.05, fs[1] + u[1] * 0.46); fl.rotation.y = Math.atan2(n[0], n[1]);
    fl.rotation.z = -0.05; this.interior.add(fl);
    // a painting above the chair, on the back wall
    const pt = at(0.7, D / 2 - 0.17);
    const pm = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.05), new THREE.MeshStandardMaterial({ map: paintingTex(idx), roughness: 0.8 }));
    pm.position.set(pt[0], 2.35, pt[1]); pm.rotation.y = Math.atan2(-n[0], -n[1]); this.interior.add(pm);
    const pf = at(0.7, D / 2 - 0.13); P.dark.box(1.85, 1.2, 0.04, GOLD, pf[0], 2.35, pf[1], angU);
    // bookcase along the end wall by the desk, full of books
    const bk = at(Lo / 2 - 0.3, 0.6), rnd = mulberry32(31 + idx);
    P.dark.box(0.4, 2.3, 3.2, WOOD, bk[0], 0.13 + 1.15, bk[1], angU);
    P.solids.push(polySolid(rectPts(bk[0], bk[1], u[0], u[1], 0.25, 1.65), 2.4));
    for (let r = 0; r < 4; r++) for (let q = -1.45; q < 1.4;) {
      const w = 0.04 + rnd() * 0.05, h = 0.26 + rnd() * 0.12, p = at(Lo / 2 - 0.52, 0.6 + q + w / 2);
      P.dark.box(0.22, h, w, [0x7a2430, 0x2c4a6e, 0x2f5a3a, 0xc9a24e, 0x5a3a1c, 0xe8dcc0][Math.floor(rnd() * 6)], p[0], 0.35 + r * 0.52 + h / 2, p[1], angU);
      q += w + 0.004;
    }
    // sofa set by the other end wall, a low table
    const sf = at(-Lo / 2 + 0.6, 1.2);
    P.dark.box(0.85, 0.45, 2.2, 0xe8dcc0, sf[0], 0.36, sf[1], angU);
    const sb = at(-Lo / 2 + 0.25, 1.2); P.dark.box(0.2, 0.85, 2.2, 0xe8dcc0, sb[0], 0.55, sb[1], angU);
    const tb = at(-Lo / 2 + 1.75, 1.2); P.dark.box(0.7, 0.42, 1.2, 0x4a2c16, tb[0], 0.34, tb[1], angU);
    P.solids.push(polySolid(rectPts(sf[0] + u[0] * 0.5, sf[1] + u[1] * 0.5, u[0], u[1], 0.95, 1.15), 0.7));
    // brass nameplate on the foyer wall beside the door, Hindi and English
    const ns = [o.door[0] - u[0] * 1.45 - n[0] * 0.42, o.door[1] - u[1] * 1.45 - n[1] * 0.42];
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 0.42), new THREE.MeshStandardMaterial({ map: namePlate(o.title[1], o.title[0]), roughness: 0.35, metalness: 0.5 }));
    plate.position.set(ns[0], 1.75, ns[1]); plate.rotation.y = Math.atan2(-n[0], -n[1]); this.interior.add(plate);
    this.offices.push({ c, u, n, seat: ch, face: -Math.atan2(-n[1], -n[0]), staff: at(-0.6, 1.9), visit: [at(0.7 - 0.75, 0.15), at(0.7 + 0.75, 0.15)],
      door: [o.door[0] - n[0] * 1.2, o.door[1] - n[1] * 1.2], title: o.title[0] });
    this.staffSpots.push({ p: at(-0.8, -0.6), kind: 'office' });
    void angN;
  }

  /** The media point outside the Makar Dwar: a bank of channel microphones, a steel barricade, cameras on tripods and
      an outside-broadcast van with its dish. */
  private mediaPoint(P: Parts, po: { x: number; z: number; dx: number; dz: number; ux: number; uz: number; D: number; W: number }) {
    const at = (s: number, o: number): P2 => [po.x + po.ux * s + po.dx * o, po.z + po.uz * s + po.dz * o];
    const ang = Math.atan2(-po.uz, po.ux), S0 = po.W / 2 + 7.5, O0 = po.D + 4.5;
    const mic = at(S0, O0);
    // the microphone stand: a pole with a cluster of channel mics and their coloured flags
    P.dark.cyl(0.18, 0.22, 0.05, 0x222222, mic[0], 0.03, mic[1], 10);
    P.dark.cyl(0.025, 0.025, 1.45, 0x2a2a2a, mic[0], 0.75, mic[1], 6);
    const flags = [0xd32f2f, 0x1565c0, 0xf9a825, 0x2e7d32, 0x6a1b9a, 0xef6c00, 0x00838f, 0xffffff, 0xc2185b];
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * Math.PI - Math.PI / 2, r = 0.09 + (k % 2) * 0.05;
      const p = [mic[0] + po.ux * Math.sin(a) * r * 1.8 + po.dx * 0.05, mic[1] + po.uz * Math.sin(a) * r * 1.8 + po.dz * 0.05];
      const y = 1.45 + Math.cos(a) * r * 0.9;
      P.dark.cyl(0.018, 0.022, 0.26, 0x1a1a1a, p[0] - po.dx * 0.1, y, p[1] - po.dz * 0.1, 6, 0, Math.PI / 2, Math.atan2(-po.dz, po.dx));
      P.plain.box(0.075, 0.075, 0.075, flags[k], p[0] - po.dx * 0.16, y, p[1] - po.dz * 0.16, ang);
    }
    // steel barricade in front of the reporters (between them and the speaker)
    for (let s = -3; s <= 3; s += 2) {
      const b = at(S0 + s, O0 + 1.1);
      P.plain.box(1.9, 0.05, 0.05, 0xb8bcc0, b[0], 1.0, b[1], ang).box(1.9, 0.05, 0.05, 0xb8bcc0, b[0], 0.35, b[1], ang);
      for (const e of [-0.9, 0.9]) {
        const l = [b[0] + po.ux * e, b[1] + po.uz * e];
        P.plain.box(0.05, 1.0, 0.05, 0xb8bcc0, l[0], 0.5, l[1], ang).box(0.05, 0.05, 0.6, 0xb8bcc0, l[0], 0.03, l[1], ang);
      }
      for (let k = 0; k < 8; k++) { const v = [b[0] + po.ux * (-0.8 + k * 0.23), b[1] + po.uz * (-0.8 + k * 0.23)]; P.plain.box(0.02, 0.62, 0.02, 0xb8bcc0, v[0], 0.67, v[1], ang); }
    }
    P.solids.push(polySolid(rectPts(at(S0, O0 + 1.1)[0], at(S0, O0 + 1.1)[1], po.ux, po.uz, 4, 0.2), 1.0));
    // cameras on tripods, a wider arc behind the reporters
    const cams: { x: number; z: number; h: number }[] = [];
    for (const s of [-3.2, -1.1, 1.1, 3.2]) {
      const p = at(S0 + s, O0 + 4.2 + Math.abs(s) * 0.15), tx = mic[0] - p[0], tz = mic[1] - p[1], h = Math.atan2(tz, tx);
      for (let k = 0; k < 3; k++) {
        const a = (k / 3) * Math.PI * 2;
        P.dark.cyl(0.012, 0.016, 1.45, 0x1a1a1a, p[0] + Math.cos(a) * 0.2, 0.7, p[1] + Math.sin(a) * 0.2, 4, Math.sin(a) * 0.15, -Math.cos(a) * 0.15);
      }
      P.dark.box(0.42, 0.24, 0.18, 0x202224, p[0], 1.52, p[1], -h);
      P.dark.cyl(0.06, 0.07, 0.22, 0x0d0d0d, p[0] + Math.cos(h) * 0.3, 1.52, p[1] + Math.sin(h) * 0.3, 10, 0, Math.PI / 2, -h);
      P.plain.box(0.18, 0.08, 0.12, 0xdcdcdc, p[0], 1.69, p[1], -h);
      this.solids.push({ kind: 'circle', x: p[0], z: p[1], r: 0.3, top: 1.8 });
      cams.push({ x: p[0] - Math.cos(h) * 0.55, z: p[1] - Math.sin(h) * 0.55, h });
    }
    // reporters behind the barricade, facing the microphones
    const reporters: { x: number; z: number; h: number }[] = [];
    for (const s of [-2.6, -1.6, -0.6, 0.5, 1.5, 2.5]) {
      const p = at(S0 + s, O0 + 1.6 + (Math.abs(s) > 2 ? 0.3 : 0));
      reporters.push({ x: p[0], z: p[1], h: Math.atan2(mic[1] - p[1], mic[0] - p[0]) });
    }
    // the outside-broadcast van: white body, cab, a satellite dish and a mast on the roof
    const vn = at(S0 + 6, O0 + 13), va = ang;
    P.plain.box(5.6, 2.3, 2.3, 0xf3f3f0, vn[0], 1.55, vn[1], va);
    const cab = at(S0 + 9.2, O0 + 13); P.plain.box(1.6, 1.8, 2.25, 0xf3f3f0, cab[0], 1.3, cab[1], va);
    P.glass.box(0.05, 0.8, 2.0, 0x26313a, cab[0] + po.ux * 0.8, 1.75, cab[1] + po.uz * 0.8, va);
    P.plain.box(5.6, 0.3, 2.32, 0x1565c0, vn[0], 1.2, vn[1], va);
    for (const w of [-1.9, 1.6, 3.2]) for (const sd of [-1.05, 1.05]) {
      const p = at(S0 + 6 + w, O0 + 13 + sd);
      P.dark.cyl(0.42, 0.42, 0.3, 0x141414, p[0], 0.42, p[1], 12, 0, Math.PI / 2, Math.atan2(-po.dz, po.dx));
    }
    P.plain.cyl(0.9, 0.9, 0.08, 0xeeeeee, vn[0], 3.3, vn[1], 18, 0, 0.9, Math.atan2(-po.uz, po.ux));
    P.dark.cyl(0.04, 0.04, 0.9, 0x666666, vn[0], 2.9, vn[1], 6);
    const ms = at(S0 + 4, O0 + 13); P.plain.cyl(0.05, 0.07, 4, 0xcccccc, ms[0], 4.7, ms[1], 6);
    this.solids.push(polySolid(rectPts(at(S0 + 6.8, O0 + 13)[0], at(S0 + 6.8, O0 + 13)[1], po.ux, po.uz, 3.7, 1.25), 3.2));
    this.media = { mic, dx: po.dx, dz: po.dz, speaker: at(S0, O0 - 0.55), reporters, cams };
  }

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
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: paintingTex(seed++), roughness: 0.8 }));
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
      if (area > 1500) {   // a bed of marigolds and salvia in the middle (two colours in rows)
        const gr = mulberry32(Math.floor(Math.abs(c[0] * 7 + c[1] * 13)));
        this.garden.bed(c[0], c[1], 1, 0, 7 + Math.min(6, area / 1500), 1.6, [0xf2a01a, 0xd9342b, 0xf2c94c, 0xd9342b], gr);
        P.plain.box(16 + Math.min(12, area / 750), 0.12, 4, 0x4a3524, c[0], 0.1, c[1], 0);   // dug earth under the bed
      }
      // clipped shrubs (cones and balls) at the corners of the hedges
      for (const q of hedge) if (!this.blocked(q[0], q[1])) this.garden.shrub(q[0], q[1], 0.75, area > 3000 ? 2.2 : 1.5, area > 3000);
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
        checkpoint({ plain: P.plain, dark: P.dark, glass: P.glass, solids: this.solids }, this.group, gate);
      } else footCheck({ plain: P.plain, dark: P.dark, glass: P.glass, solids: this.solids }, this.group, gate);
    }
    // parking: bays (cars reversed in, nose to the road) along the service roads, in runs of at least four (asphalt, white lines, a wheel stop)
    {
      const asphalt = new Builder(), PW = 2.6, PD = 5.2;
      const svc = this.d.paths.filter((p) => p.k === 'service').map((p) => p.p.filter((q) => pointInPoly(q[0], q[1], fence))).filter((p) => p.length > 1);
      const nearOther = (x: number, z: number, self: P2[]) => this.d.paths.some((p) => p.p !== self && p.p.some((q, i) => i > 0 && (() => { const c = closestOnSeg(x, z, p.p[i - 1][0], p.p[i - 1][1], q[0], q[1]); return Math.hypot(c.x - x, c.z - z) < (p.k === 'service' ? 6.5 : 3.5); })()));
      const inner = this.expand(fence, -4);
      for (const pts of svc) {
        const self = this.d.paths.find((p) => p.p.length >= pts.length && p.p.includes(pts[0]))?.p ?? pts;
        for (let i = 1; i < pts.length; i++) {
          const a = pts[i - 1], b = pts[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (L < 16) continue;
          const ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L;
          for (const side of [-1, 1]) {
            const nx = -uz * side, nz = ux * side, off = 3 + 0.4 + PD / 2;
            let run: { x: number; z: number; h: number }[] = [];
            const flushRun = () => {
              if (run.length >= 4 && this.parkSpots.length < 70) {
                for (const sp of run) {
                  this.parkSpots.push(sp);
                  const ang = Math.atan2(-uz, ux);
                  asphalt.box(PW, 0.03, PD, 0x3b3d40, sp.x, 0.075, sp.z, ang);
                  const ex = sp.x + ux * PW / 2, ez = sp.z + uz * PW / 2;
                  asphalt.box(0.1, 0.035, PD - 0.4, 0xf2f2ee, ex, 0.08, ez, ang);
                  const w = { x: sp.x + nx * (PD / 2 - 0.6), z: sp.z + nz * (PD / 2 - 0.6) };
                  asphalt.box(1.6, 0.12, 0.2, 0xd9d4c8, w.x, 0.12, w.z, ang);
                }
                const f = run[0]; asphalt.box(0.1, 0.035, PD - 0.4, 0xf2f2ee, f.x - ux * PW / 2, 0.08, f.z - uz * PW / 2, Math.atan2(-uz, ux));
                const m = run[Math.floor(run.length / 2)], sx = m.x + nx * (PD / 2 + 0.8), sz = m.z + nz * (PD / 2 + 0.8);
                signBoard(this.group, P.plain, signMat(['पार्किंग — केवल अधिकृत वाहन', 'PARKING · AUTHORISED VEHICLES ONLY'], '#0d3b66'), sx, sz, Math.atan2(-nx, -nz), 1.8, 0.7, 1.2);
                this.solids.push({ kind: 'circle', x: sx, z: sz, r: 0.25, top: 2 });
              }
              run = [];
            };
            for (let t = 8; t < L - 8; t += PW) {
              const x = a[0] + ux * t + nx * off, z = a[1] + uz * t + nz * off;
              const ok = pointInPoly(x, z, inner) && [-2, 0, 2].every((k) => !this.blocked(x + nx * k, z + nz * k)) && !nearOther(x, z, self)
                && !this.vehicleGates.some((g) => Math.hypot(g.x - x, g.z - z) < 22) && !this.parkSpots.some((q) => Math.hypot(q.x - x, q.z - z) < 2.4);
              if (ok) run.push({ x, z, h: Math.atan2(-nz, -nx) }); else flushRun();
            }
            flushRun();
          }
        }
      }
      if (asphalt.parts.length) { const m = asphalt.mesh(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 })); m.receiveShadow = true; this.group.add(m); }
    }
    // national flags: a pair at every ceremonial porch, a row along the widest gate's approach
    const WIND = 0.7;
    // (at the porch's front corners, clear of the drive along the kerb where the VIP cars stop)
    for (const po of this.porches) if (po.big) for (const sd of [-1, 1]) {
      const x = po.x + po.ux * sd * (po.W / 2 + 2.5) + po.dx * (po.D + 1.2), z = po.z + po.uz * sd * (po.W / 2 + 2.5) + po.dz * (po.D + 1.2);
      if (!this.blocked(x, z)) { this.flags.add(P.plain, x, z, 0, 14, 3.2, WIND); this.solids.push({ kind: 'circle', x, z, r: 0.5, top: 14 }); }
    }
    const main = [...this.vehicleGates].sort((a, b) => b.w - a.w)[0];
    if (main) {
      for (let k = 0; k < 4; k++) for (const sd of [-1, 1]) {
        const x = main.x + main.ux * sd * (main.w / 2 + 6) + main.nx * (14 + k * 12), z = main.z + main.uz * sd * (main.w / 2 + 6) + main.nz * (14 + k * 12);
        if (!this.blocked(x, z)) { this.flags.add(P.plain, x, z, 0, 9, 2.1, WIND); this.solids.push({ kind: 'circle', x, z, r: 0.4, top: 9 }); }
      }
      const sx = main.x + main.ux * (main.w / 2 + 4.5) - main.nx * 2.5, sz = main.z + main.uz * (main.w / 2 + 4.5) - main.nz * 2.5;
      signBoard(this.group, P.plain, signMat(['संसद भवन', 'PARLIAMENT HOUSE'], '#7a2e1d', '#f4d6a4', 768, 256), sx, sz, Math.atan2(-main.nx, -main.nz), 3.6, 1.2, 0.6, false);
      P.red.box(4, 0.6, 0.5, DARKRED, sx + main.nx * 0.3, 0.3, sz + main.nz * 0.3, Math.atan2(-main.uz, main.ux));
    }
    this.flags.build(this.group);
    this.garden.build(this.group);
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
    if (this.winPos.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(this.winPos, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(this.winUv, 2));
      g.computeVertexNormals();
      const tex = windowAtlas();
      const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.18, metalness: 0.35, envMapIntensity: 1.3, emissiveMap: tex, emissive: 0x2a2116, side: THREE.DoubleSide }));
      m.receiveShadow = true;
      into.add(m);
      this.winPos = []; this.winUv = []; this.winN = [];
    }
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

  /** chamber furniture groups (seats, tiers, desk kits), shown only near / inside their House */
  chamberFurniture: { room: P2[]; x: number; z: number; group: THREE.Group }[] = [];
  /** Per frame, from the camera spot: hide what walls and roofs hide anyway. */
  view(cx: number, cz: number) {
    // from inside the House, or close to one of its doors (not from the committee rooms behind its walls)
    for (const f of this.chamberFurniture) {
      const ch = this.chambers.find((c) => c.room === f.room);
      f.group.visible = pointInPoly(cx, cz, f.room) || (ch ? ch.doors.some((d) => Math.hypot(d[0] - cx, d[1] - cz) < 12) : Math.hypot(f.x - cx, f.z - cz) < 42);
    }
  }

  /** Per frame: pendulum swing (slowly turning plane) and the flag. */
  update(t: number) {
    this.flags.update(t);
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

/** Four kinds of window in one texture: bronze frame with two mullions and a transom; the glass reflects the sky
    (light at the top, darker low down, a soft diagonal sheen); behind it nothing, cream curtains, blinds, or a
    lamplit room. */
let winTex: THREE.Texture | null = null;
function windowAtlas(): THREE.Texture {
  if (winTex) return winTex;
  const S = 512, H = S / 2, cv = document.createElement('canvas'); cv.width = cv.height = S;
  const c = cv.getContext('2d')!;
  for (let k = 0; k < 4; k++) {
    const ox = (k % 2) * H, oy = Math.floor(k / 2) * H, f = 12, w = H - 2 * f;
    c.fillStyle = '#3a2c1e'; c.fillRect(ox, oy, H, H);
    // glass: sky reflection
    const gr = c.createLinearGradient(0, oy + f, 0, oy + H - f);
    gr.addColorStop(0, '#b9cad6'); gr.addColorStop(0.45, '#7d94a5'); gr.addColorStop(1, '#3c4b57');
    c.fillStyle = gr; c.fillRect(ox + f, oy + f, w, w);
    // what is behind it
    if (k === 1) { for (const sd of [0, 1]) { const g2 = c.createLinearGradient(ox + f + sd * w * 0.68, 0, ox + f + sd * w * 0.68 + w * 0.32, 0); g2.addColorStop(0, '#e9dfc9'); g2.addColorStop(0.5, '#cfc2a6'); g2.addColorStop(1, '#e9dfc9'); c.globalAlpha = 0.85; c.fillStyle = g2; c.fillRect(ox + f + sd * w * 0.68, oy + f, w * 0.32, w); } }
    if (k === 2) { c.globalAlpha = 0.7; for (let y = oy + f; y < oy + f + w * 0.55; y += 7) { c.fillStyle = '#d8d2c2'; c.fillRect(ox + f, y, w, 4); } }
    if (k === 3) { const g3 = c.createRadialGradient(ox + H / 2, oy + H * 0.7, 4, ox + H / 2, oy + H * 0.7, w * 0.7); g3.addColorStop(0, '#f6d58f'); g3.addColorStop(1, 'rgba(160,110,50,0.2)'); c.globalAlpha = 0.75; c.fillStyle = g3; c.fillRect(ox + f, oy + f, w, w); }
    c.globalAlpha = 1;
    // sheen
    c.save(); c.beginPath(); c.rect(ox + f, oy + f, w, w); c.clip();
    c.globalAlpha = 0.18; c.fillStyle = '#ffffff'; c.beginPath(); c.moveTo(ox + f + w * 0.1, oy + H - f); c.lineTo(ox + f + w * 0.45, oy + f); c.lineTo(ox + f + w * 0.62, oy + f); c.lineTo(ox + f + w * 0.27, oy + H - f); c.fill();
    c.restore(); c.globalAlpha = 1;
    // mullions and transom
    c.fillStyle = '#2e2216';
    for (const t of [1 / 3, 2 / 3]) c.fillRect(ox + f + w * t - 3, oy + f, 6, w);
    c.fillRect(ox + f, oy + f + w * 0.28 - 3, w, 6);
    c.strokeStyle = '#5a4630'; c.lineWidth = 3; c.strokeRect(ox + f - 1.5, oy + f - 1.5, w + 3, w + 3);
  }
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  winTex = t;
  return t;
}
