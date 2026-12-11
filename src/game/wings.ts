/**
 * The office ring of the new Parliament, opened up (Parliament overhaul, phase 2): from every entrance foyer a
 * panelled corridor runs along the ring, with rooms on both sides —
 *  committee rooms (a horseshoe table, microphones, the chairperson under the tricolour, a screen),
 *  the Parliament Library's reading room (stacks, reading tables with green lamps, the issue desk),
 *  the members' cafeteria (a serving counter with the day's thali, tea urns, tables of four),
 *  the press room (desks with laptops facing a wall of screens), members' lounges (sofa sets) and washrooms.
 * Portraits of the nation's makers line the corridor walls, a brass nameplate in Hindi and English by every door.
 * Everything is plain static geometry (merged by the estate's builders); the people in the rooms are put in by
 * precinct.ts from the seat lists here.
 */
import * as THREE from 'three';
import { pointInPoly, mulberry32, type Builder, type P2 } from './util';
import type { Solid } from './world';
import { signMat } from './estateProps';

export type RoomKind = 'committee' | 'library' | 'cafeteria' | 'press' | 'lounge' | 'gents' | 'ladies';
export interface Seat { x: number; z: number; fx: number; fz: number; y: number; role: 'member' | 'staff' | 'civil' | 'chair'; lap?: boolean }
export interface WingRoom {
  kind: RoomKind; title: [string, string]; no: number;
  c: P2; u: P2; n: P2; len: number; dep: number; rect: P2[]; door: P2; doorW: number;
  seats: Seat[]; stand: { p: P2; f: P2 }[];
}
export interface Wing { fi: number; s: number; mouth: P2; u: P2; d: P2; len: number; rect: P2[]; rooms: WingRoom[]; spots: P2[] }

interface Door { x: number; z: number; w: number; h: number }
/** what the estate lends the wing builder (its builders, textures and the lists it keeps) */
export interface WingHost {
  P: { red: Builder; buff: Builder; glass: Builder; plain: Builder; dark: Builder; solids: Solid[];
    walls(b: Builder, ring: P2[], y0: number, y1: number, th: number, color: number, doors?: Door[], collide?: boolean, closed?: boolean): void };
  interior: THREE.Group;
  floor(pts: P2[], tex: THREE.Texture, tile: number): void;
  ceil(pts: P2[], y: number): void;
  light(a: P2, b: P2, y: number): void;
  painting(seed: number): THREE.Texture;
  plate(hi: string, en: string): THREE.Texture;
  tricolour(): THREE.Texture;
  marble(): THREE.Texture;
  carpet(base: string, motif: string): THREE.Texture;
}

const H = 3.6, FL = 0.13, SEAT_Y = FL + 0.45;
const WOOD = 0x6b4426, TEAK = 0x4a2c16, CREAM = 0xefe4cf, GOLD = 0xc9a24e, LEATHER = 0x5a2a1a, STEEL = 0xb8bcc0;
const rectPts = (cx: number, cz: number, ux: number, uz: number, hu: number, hn: number): P2[] => {
  const nx = -uz, nz = ux;
  return [[cx - ux * hu - nx * hn, cz - uz * hu - nz * hn], [cx + ux * hu - nx * hn, cz + uz * hu - nz * hn],
    [cx + ux * hu + nx * hn, cz + uz * hu + nz * hn], [cx - ux * hu + nx * hn, cz - uz * hu + nz * hn]];
};
const polySolid = (pts: P2[], top: number): Solid => {
  let minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
  for (const p of pts) { minx = Math.min(minx, p[0]); maxx = Math.max(maxx, p[0]); minz = Math.min(minz, p[1]); maxz = Math.max(maxz, p[1]); }
  return { kind: 'poly', pts, minx, maxx, minz, maxz, top } as Solid;
};

/* ------------------------------------------------------------------ layout */
const SPEC: Record<RoomKind, { len: number; min: number }> = {
  library: { len: 17, min: 8.5 }, cafeteria: { len: 16, min: 8.5 }, committee: { len: 13, min: 7 }, press: { len: 12, min: 6 },
  lounge: { len: 10, min: 6 }, gents: { len: 4.4, min: 3.5 }, ladies: { len: 4.4, min: 3.5 },
};
const TITLE: Record<RoomKind, [string, string]> = {
  committee: ['समिति कक्ष', 'Committee Room'], library: ['संसद ग्रंथालय - पठन कक्ष', 'Parliament Library - Reading Room'],
  cafeteria: ['सदस्य जलपान गृह', "Members' Cafeteria"], press: ['प्रेस कक्ष', 'Press Room'], lounge: ['सदस्य विश्राम कक्ष', "Members' Lounge"],
  gents: ['पुरुष', 'Gents'], ladies: ['महिला', 'Ladies'],
};

/**
 * Corridors and rooms beside the foyers. The minister's office (officeT gives its span along the foyer) keeps the
 * inner end of each side; the corridor runs past it, rooms on its facade side and, beyond the office, on its inner side.
 */
export const wingDebug: string[] = [];
/** where the minister's office stands along a foyer of length L (t from the foyer's middle, + towards the facade):
    the inner end; on the narrow foyers it is shortened so a corridor still passes it on the facade side */
export function officeSpan(L: number): [number, number] {
  const t0 = -L / 2 + 0.9;
  return [t0, t0 + (L >= 20 ? Math.min(9, L - 3.5) : Math.max(6, Math.min(9, L - 5.6)))];
}
export function planWings(foyers: { a: P2; f: P2; dir: P2; w: number }[], outer: P2[], zone: P2[]): Wing[] {
  const wings: Wing[] = [];
  const queue: RoomKind[] = ['library', 'cafeteria', 'committee', 'press', 'lounge', 'committee', 'cafeteria', 'committee', 'lounge', 'committee', 'committee', 'committee'];
  const inRing = (r: P2[]) => r.every((p) => pointInPoly(p[0], p[1], outer) && !pointInPoly(p[0], p[1], zone));
  let committeeNo = 0;
  foyers.forEach((f, fi) => {
    const L = Math.hypot(f.f[0] - f.a[0], f.f[1] - f.a[1]), d = f.dir;
    const mid: P2 = [(f.f[0] + f.a[0]) / 2, (f.f[1] + f.a[1]) / 2];
    const [, oT1] = officeSpan(L);
    const tc = oT1 + 2.2, MAXN = f.w / 2 + 44;
    for (const s of [-1, 1]) {
      const u: P2 = [-d[1] * s, d[0] * s];
      const P = (t: number, n: number): P2 => [mid[0] + d[0] * t + u[0] * n, mid[1] + d[1] * t + u[1] * n];
      const rooms: WingRoom[] = [], q0 = [...queue], c0 = committeeNo;
      const side = (sd: 1 | -1, n0: number, dep: number, first: RoomKind[]) => {
        let n = n0;
        const wall = tc + sd * 1.9;
        const place = (kind: RoomKind): boolean => {
          const { len } = SPEC[kind];
          if (n + len > MAXN) return false;
          const c = P(wall + sd * dep / 2, n + len / 2), nR: P2 = [d[0] * sd, d[1] * sd];
          const rect = rectPts(c[0], c[1], u[0], u[1], len / 2, dep / 2);
          if (!inRing(rectPts(c[0], c[1], u[0], u[1], len / 2 + 0.8, dep / 2 + 0.8))) { wingDebug.push(`f${fi}s${s} sd${sd} ${kind} n${n.toFixed(1)} dep${dep.toFixed(1)} out of ring`); return false; }
          const big = kind === 'library' || kind === 'cafeteria';
          const doorN = big ? n + len / 2 : n + 1.3;
          rooms.push({ kind, title: kind === 'committee' ? [`${TITLE.committee[0]} ${committeeNo + 1}`, `${TITLE.committee[1]} ${committeeNo + 1}`] : TITLE[kind],
            no: kind === 'committee' ? committeeNo++ : 0, c, u, n: nR, len, dep, rect, door: P(tc + sd * 1.75, doorN), doorW: big ? 2.4 : 1.3, seats: [], stand: [] });
          n += len + 0.3;
          return true;
        };
        for (const k of first) if (!place(k)) return;
        for (let i = 0; i < queue.length && n < MAXN - 4; ) {
          const k = queue[i];
          if (SPEC[k].min <= dep && place(k)) { queue.splice(i, 1); continue; }
          i++;
        }
      };
      const tF = Math.min(L / 2 - 0.9, tc + 1.9 + 11), depF = tF - (tc + 1.9);
      const depI = (tc - 1.9) - (-L / 2 + 0.9);
      const wet: RoomKind[] = ['gents', 'ladies'];
      if (depF >= 3.5) side(1, f.w / 2 + 0.2, depF, wet);
      if (depI >= 6) side(-1, f.w / 2 + 7.6, Math.min(depI, 11), depF >= 3.5 ? [] : wet);
      const reject = () => { queue.splice(0, queue.length, ...q0); committeeNo = c0; };
      wingDebug.push(`f${fi}s${s} L${L.toFixed(1)} tc${tc.toFixed(1)} depF${depF.toFixed(1)} depI${depI.toFixed(1)} rooms${rooms.length}`);
      if (!rooms.length) { reject(); continue; }
      const end = Math.max(...rooms.map((r) => {
        const k = (r.c[0] - mid[0]) * u[0] + (r.c[1] - mid[1]) * u[1];
        return k + r.len / 2;
      })) + 0.3;
      const len = end - f.w / 2;
      const c = P(tc, f.w / 2 + len / 2);
      const rect = rectPts(c[0], c[1], u[0], u[1], len / 2 + 0.4, 1.75);
      if (!inRing(rectPts(c[0], c[1], u[0], u[1], len / 2, 2.2))) { wingDebug.push(`f${fi}s${s} corridor out of ring`); reject(); continue; }
      const spots: P2[] = [P(tc, f.w / 2 + 3), P(tc, f.w / 2 + len * 0.55), P(tc, end - 2)];
      wings.push({ fi, s, mouth: P(tc, f.w / 2), u, d, len, rect, rooms, spots });
    }
  });
  return wings;
}
/** the rectangles to clear out of the ring's solid mass */
export const wingCuts = (w: Wing): P2[][] => [w.rect, ...w.rooms.map((r) => rectPts(r.c[0], r.c[1], r.u[0], r.u[1], r.len / 2 + 0.15, r.dep / 2 + 0.15))];

/* ------------------------------------------------------------------ textures */
const texCache = new Map<string, THREE.Texture>();
function canvasTex(key: string, w: number, h: number, draw: (t: CanvasRenderingContext2D) => void, repeat = false) {
  const hit = texCache.get(key);
  if (hit) return hit;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d')!);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
  if (repeat) tex.wrapS = THREE.RepeatWrapping;
  texCache.set(key, tex);
  return tex;
}
/** an oil portrait of a (made-up) statesman or stateswoman: dark ground, shoulders, head, cap or hair, a little light */
function portraitTex(seed: number) {
  return canvasTex('portrait' + (seed % 12), 256, 320, (t) => {
    const r = mulberry32(400 + (seed % 12));
    const g = t.createRadialGradient(128, 120, 20, 128, 160, 220);
    const bgs = [['#5a4a32', '#1e1912'], ['#3d4a52', '#14191c'], ['#5c3a2e', '#1d120e'], ['#40503a', '#151b12']][seed % 4];
    g.addColorStop(0, bgs[0]); g.addColorStop(1, bgs[1]); t.fillStyle = g; t.fillRect(0, 0, 256, 320);
    const skin = ['#b88a66', '#a07555', '#c69a74', '#8d6446'][Math.floor(r() * 4)];
    const cloth = ['#f1ece0', '#efe6d0', '#3b2f28', '#e9e2d2', '#7a6248', '#d8d0bc'][Math.floor(r() * 6)];
    const fem = seed % 3 === 2;
    // shoulders (kurta, jacket or sari)
    t.fillStyle = cloth; t.beginPath(); t.moveTo(30, 320); t.bezierCurveTo(40, 230, 90, 215, 128, 214); t.bezierCurveTo(166, 215, 216, 230, 226, 320); t.fill();
    if (fem) { t.fillStyle = ['#8c2a32', '#2f5a7a', '#c58a2a'][seed % 3]; t.beginPath(); t.moveTo(70, 320); t.lineTo(150, 214); t.lineTo(175, 222); t.lineTo(110, 320); t.fill(); }
    else if (r() < 0.5) { t.fillStyle = '#2b2b30'; t.beginPath(); t.moveTo(60, 320); t.lineTo(100, 222); t.lineTo(128, 250); t.lineTo(156, 222); t.lineTo(196, 320); t.fill(); }
    // neck, head
    t.fillStyle = skin; t.fillRect(112, 180, 32, 40);
    t.beginPath(); t.ellipse(128, 145, 38, 48, 0, 0, Math.PI * 2); t.fill();
    t.fillStyle = 'rgba(255,240,220,0.18)'; t.beginPath(); t.ellipse(116, 132, 14, 24, -0.3, 0, Math.PI * 2); t.fill();
    t.fillStyle = 'rgba(0,0,0,0.25)'; t.beginPath(); t.ellipse(146, 150, 14, 30, 0.2, 0, Math.PI * 2); t.fill();
    // hair / cap / glasses
    const top = Math.floor(r() * 4);
    if (fem) { t.fillStyle = '#1b1512'; t.beginPath(); t.ellipse(128, 118, 42, 30, 0, Math.PI, Math.PI * 2); t.fill(); t.fillRect(88, 118, 10, 60); t.fillRect(158, 118, 10, 60); }
    else if (top === 0) { t.fillStyle = '#f3f0e8'; t.beginPath(); t.moveTo(88, 112); t.lineTo(168, 112); t.lineTo(160, 88); t.lineTo(96, 88); t.fill(); }   // a white cap
    else if (top === 1) { t.fillStyle = '#d9d4cb'; t.beginPath(); t.ellipse(128, 112, 38, 18, 0, Math.PI, Math.PI * 2); t.fill(); }                    // grey hair
    else { t.fillStyle = '#1d1a18'; t.beginPath(); t.ellipse(128, 110, 40, 22, 0, Math.PI, Math.PI * 2); t.fill(); }
    if (r() < 0.4) { t.strokeStyle = '#1a1a1a'; t.lineWidth = 2.5; t.strokeRect(104, 136, 20, 13); t.strokeRect(132, 136, 20, 13); t.beginPath(); t.moveTo(124, 142); t.lineTo(132, 142); t.stroke(); }
    t.fillStyle = 'rgba(40,20,10,0.55)'; t.fillRect(110, 140, 10, 3); t.fillRect(136, 140, 10, 3); t.fillRect(118, 172, 20, 3);
    // varnish and brush texture
    for (let i = 0; i < 1800; i++) { t.fillStyle = `rgba(${r() < 0.5 ? '255,240,200' : '0,0,0'},${0.03 + r() * 0.04})`; t.fillRect(r() * 256, r() * 320, 2 + r() * 4, 1 + r() * 2); }
  });
}
/** book spines on a shelf: a row of cloth and leather bindings with gilt bands (tiles sideways) */
function spineTex(seed: number) {
  return canvasTex('spines' + seed, 512, 64, (t) => {
    const r = mulberry32(900 + seed);
    t.fillStyle = '#2a1a10'; t.fillRect(0, 0, 512, 64);
    for (let x = 0; x < 512;) {
      const w = 5 + Math.floor(r() * 9), h = 40 + Math.floor(r() * 22);
      t.fillStyle = ['#7a2430', '#2c4a6e', '#2f5a3a', '#5a3a1c', '#8a6a3a', '#1f2a3a', '#6e2a1a', '#d9cfb5', '#3a3358'][Math.floor(r() * 9)];
      t.fillRect(x, 64 - h, w - 1, h);
      t.fillStyle = 'rgba(214,180,90,0.75)'; t.fillRect(x, 64 - h + 5, w - 1, 2); t.fillRect(x, 64 - 9, w - 1, 2);
      t.fillStyle = 'rgba(0,0,0,0.25)'; t.fillRect(x + w - 2, 64 - h, 1, h);
      x += w;
    }
  }, true);
}
/** a news channel on a press-room screen (generic, no real channel) */
function screenTex(seed: number) {
  return canvasTex('screen' + seed, 256, 144, (t) => {
    const r = mulberry32(700 + seed);
    const g = t.createLinearGradient(0, 0, 256, 144); g.addColorStop(0, ['#1d3a6e', '#4a1d2a', '#1d4a3a'][seed % 3]); g.addColorStop(1, '#0c0f18');
    t.fillStyle = g; t.fillRect(0, 0, 256, 144);
    t.fillStyle = 'rgba(240,220,200,0.85)'; t.beginPath(); t.ellipse(90 + r() * 70, 70, 22, 28, 0, 0, Math.PI * 2); t.fill();
    t.fillStyle = '#2a2a2e'; t.fillRect(50 + r() * 60, 96, 90, 48);
    t.fillStyle = '#c0182a'; t.fillRect(0, 112, 256, 18); t.fillStyle = '#ffffff'; t.font = 'bold 12px sans-serif'; t.fillText('LIVE  ·  PARLIAMENT  ·  BREAKING', 8, 125);
    t.fillStyle = '#f2c230'; t.fillRect(0, 130, 256, 14);
    t.fillStyle = '#c0182a'; t.fillRect(196, 8, 50, 18); t.fillStyle = '#fff'; t.fillText('LIVE', 206, 21);
  });
}

/* ------------------------------------------------------------------ building */
export function buildWing(h: WingHost, w: Wing, idx: number) {
  const { P } = h, u = w.u, d = w.d;
  const ang = Math.atan2(-u[1], u[0]);
  const at = (n: number, q: number): P2 => [w.mouth[0] + u[0] * n + d[0] * q, w.mouth[1] + u[1] * n + d[1] * q];
  const doors = (sd: number): Door[] => w.rooms.filter((r) => (r.n[0] * d[0] + r.n[1] * d[1]) * sd > 0).map((r) => ({ x: r.door[0], z: r.door[1], w: r.doorW, h: 2.6 }));
  // floor, ceiling, light, runner carpet
  h.floor(w.rect, h.marble(), 4);
  h.ceil(w.rect, H);
  h.light(at(1, 0), at(w.len - 1, 0), H - 0.05);
  const rm = at(w.len / 2 + 0.6, 0);
  // (raised clear of the floor, which is drawn pulled towards the camera)
  P.red.box(w.len - 1.6, 0.03, 1.3, 0x7a2430, rm[0], FL + 0.025, rm[1], ang);
  for (const q of [-0.6, 0.6]) { const p = at(w.len / 2 + 0.6, q); P.dark.box(w.len - 1.6, 0.034, 0.06, GOLD, p[0], FL + 0.027, p[1], ang); }
  // the two side walls (doors into the rooms), the end wall; teak dado and cornice on the corridor faces
  for (const sd of [-1, 1]) {
    const line: P2[] = [at(0.15, sd * 1.75), at(w.len, sd * 1.75)];
    P.walls(P.plain, line, 0, H, 0.3, CREAM, doors(sd), true, false);
    const face: P2[] = [at(0.15, sd * 1.58), at(w.len - 0.15, sd * 1.58)];
    P.walls(P.dark, face, FL, 1.1, 0.04, WOOD, doors(sd), false, false);
    P.walls(P.dark, face, H - 0.25, H, 0.06, 0x8a6a44, [], false, false);
  }
  P.walls(P.plain, [at(w.len, -1.9), at(w.len, 1.9)], 0, H, 0.3, CREAM, [], true, false);
  // the end wall: a large landscape between two potted palms
  const ew = at(w.len - 0.17, 0);
  wallPic(h, h.painting(20 + idx), ew, ang + Math.PI / 2 * 0, 2.4, 1.5, 1.95, [-u[0], -u[1]]);
  for (const q of [-1.2, 1.2]) pottedPlant(P, at(w.len - 0.6, q));
  // portraits along both walls, clear of the doors
  let k = idx * 7;
  for (const sd of [-1, 1]) for (let n = 2.2; n < w.len - 1.2; n += 3.4) {
    const p = at(n, sd * 1.55);
    if (w.rooms.some((r) => Math.hypot(r.door[0] - p[0], r.door[1] - p[1]) < r.doorW / 2 + 1.1)) continue;
    wallPic(h, portraitTex(k++), p, 0, 0.78, 0.98, 1.85, [-d[0] * sd, -d[1] * sd]);
  }
  // the mouth: teak architrave on the foyer side, a bilingual board listing the rooms
  const mo = at(-0.42, 0);
  for (const q of [-1.65, 1.65]) { const p = at(-0.42, q); P.dark.box(0.14, 3.3, 0.16, WOOD, p[0], FL + 1.6, p[1], ang + Math.PI / 2); }
  P.dark.box(0.16, 0.16, 3.46, WOOD, mo[0], 3.4, mo[1], ang + Math.PI / 2);
  const names = [...new Set(w.rooms.filter((r) => r.kind !== 'gents' && r.kind !== 'ladies').map((r) => r.kind === 'committee' ? 'committee' : r.kind))];
  const cn = w.rooms.filter((r) => r.kind === 'committee').map((r) => r.no + 1);
  const en = names.map((k) => k === 'committee' ? `Committee Rooms ${cn.length > 1 ? cn[0] + '-' + cn[cn.length - 1] : cn[0]}` : TITLE[k as RoomKind][1]).join('  ·  ');
  const hi = names.map((k) => k === 'committee' ? `समिति कक्ष ${cn.length > 1 ? cn[0] + '-' + cn[cn.length - 1] : cn[0]}` : TITLE[k as RoomKind][0]).join('  ·  ');
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 0.62), signMat([hi, en + '  →'], '#3b2412', '#f0d68a', 1024, 186));
  const sp = at(-0.5, 0);
  sign.position.set(sp[0], 3.95, sp[1]); sign.rotation.y = Math.atan2(-u[0], -u[1]);
  h.interior.add(sign);
  w.rooms.forEach((r, i) => buildRoom(h, w, r, idx * 10 + i));
}

/** a framed picture hung on a wall: the frame a gilt box, the canvas a plane facing `face` */
function wallPic(h: WingHost, tex: THREE.Texture, p: P2, _a: number, wd: number, ht: number, y: number, face: P2) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(wd, ht), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.75 }));
  m.position.set(p[0] + face[0] * 0.05, y, p[1] + face[1] * 0.05); m.rotation.y = Math.atan2(face[0], face[1]);
  h.interior.add(m);
  // the gilt frame: its width along the wall (local x turned onto the wall's direction), its depth along the normal
  h.P.dark.box(wd + 0.12, ht + 0.12, 0.05, GOLD, p[0], y, p[1], Math.atan2(-face[0], -face[1]));
}
function pottedPlant(P: WingHost['P'], p: P2) {
  P.dark.cyl(0.22, 0.17, 0.45, 0x8a5a3a, p[0], FL + 0.22, p[1], 10);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2;
    P.plain.box(0.06, 0.9, 0.22, 0x3f6b2f, p[0] + Math.cos(a) * 0.12, FL + 0.95, p[1] + Math.sin(a) * 0.12, a, 0, 0.35);
  }
}

/** a chair facing f (unit vector): seat, back, a pedestal */
function chair(P: WingHost['P'], x: number, z: number, f: P2, col = LEATHER, hiBack = false) {
  const a = Math.atan2(-f[1], f[0]);
  P.dark.box(0.5, 0.08, 0.5, col, x, SEAT_Y - 0.04, z, a);
  const bh = hiBack ? 0.95 : 0.6;
  P.dark.box(0.07, bh, 0.5, col, x - f[0] * 0.27, SEAT_Y + bh / 2, z - f[1] * 0.27, a);
  P.dark.cyl(0.035, 0.035, SEAT_Y - FL - 0.08, 0x222222, x, FL + (SEAT_Y - FL - 0.08) / 2, z, 6);
  P.dark.cyl(0.25, 0.25, 0.03, 0x222222, x, FL + 0.015, z, 8);
}

function buildRoom(h: WingHost, w: Wing, r: WingRoom, seed: number) {
  const { P } = h, { u, n, len, dep } = r;
  // corridor wall line (room's front) at depth 0, back wall at dep; x along the corridor
  const c0: P2 = [r.c[0] - n[0] * dep / 2, r.c[1] - n[1] * dep / 2];
  const at = (x: number, y: number): P2 => [c0[0] + u[0] * x + n[0] * y, c0[1] + u[1] * x + n[1] * y];
  const angU = Math.atan2(-u[1], u[0]);
  const rnd = mulberry32(55 + seed);
  // walls: the two ends and the back (the front is the corridor wall); dado and cornice inside
  const ring: P2[] = [at(len / 2, -0.15), at(len / 2, dep), at(-len / 2, dep), at(-len / 2, -0.15)];
  P.walls(P.plain, ring, 0, H, 0.3, CREAM, [], true, false);
  const wet = r.kind === 'gents' || r.kind === 'ladies';
  const inset: P2[] = [at(len / 2 - 0.17, 0.02), at(len / 2 - 0.17, dep - 0.17), at(-len / 2 + 0.17, dep - 0.17), at(-len / 2 + 0.17, 0.02)];
  if (!wet) {
    P.walls(P.dark, inset, FL, 1.1, 0.04, WOOD, [], false, false);
    P.walls(P.dark, inset, H - 0.25, H, 0.06, 0x8a6a44, [], false, false);
    const fr: P2[] = [at(-len / 2 + 0.17, 0.17), at(len / 2 - 0.17, 0.17)];
    P.walls(P.dark, fr, FL, 1.1, 0.04, WOOD, [{ x: r.door[0] + n[0] * 0.17, z: r.door[1] + n[1] * 0.17, w: r.doorW, h: 2.6 }], false, false);
  } else P.walls(P.plain, [...inset, inset[0]], FL, 1.6, 0.03, 0xdfe6e8, [{ x: r.door[0] + n[0] * 0.17, z: r.door[1] + n[1] * 0.17, w: r.doorW, h: 2.6 }], false, false);   // tiles
  const floorTex = wet || r.kind === 'cafeteria' || r.kind === 'press' ? h.marble()
    : h.carpet(r.kind === 'library' ? '#1f3d2e' : r.kind === 'lounge' ? '#4a2328' : ['#5b2328', '#1f4a45', '#3a3358'][r.no % 3], '#c9a24e');
  h.floor(r.rect, floorTex, wet ? 2 : 3);
  h.ceil(r.rect, H);
  h.light(at(-len / 2 + 1, dep / 2), at(len / 2 - 1, dep / 2), H - 0.05);
  if (dep > 7) h.light(at(-len / 2 + 1, dep * 0.2), at(len / 2 - 1, dep * 0.2), H - 0.05);
  // door: teak architrave on both faces, the nameplate on the corridor side
  const dx = (r.door[0] - c0[0]) * u[0] + (r.door[1] - c0[1]) * u[1];
  for (const y of [-0.42, 0.25]) {
    for (const sx of [-r.doorW / 2 - 0.07, r.doorW / 2 + 0.07]) { const p = at(dx + sx, y); P.dark.box(0.12, 2.7, 0.06, WOOD, p[0], FL + 1.35, p[1], angU); }
    const p = at(dx, y); P.dark.box(r.doorW + 0.26, 0.12, 0.06, WOOD, p[0], FL + 2.7, p[1], angU);
  }
  const np = at(dx + (r.doorW / 2 + 0.75) * (dx > 0 ? -1 : 1), -0.37);
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(1.0, 0.38), new THREE.MeshStandardMaterial({ map: h.plate(r.title[0], r.title[1]), roughness: 0.35, metalness: 0.5 }));
  plate.position.set(np[0], 1.7, np[1]); plate.rotation.y = Math.atan2(-n[0], -n[1]);
  h.interior.add(plate);
  const seat = (x: number, y: number, f: P2, role: Seat['role'], lap = false) => {
    const p = at(x, y); r.seats.push({ x: p[0], z: p[1], fx: f[0], fz: f[1], y: lap ? FL + 0.42 : SEAT_Y, role, lap });
  };
  const back: P2 = [-n[0], -n[1]], fw: P2 = [n[0], n[1]], ul: P2 = [-u[0], -u[1]];

  if (r.kind === 'committee') {
    // the horseshoe: two long tables and the head table at +x, open towards the screen at -x
    const tw = len - 6.0, yc = dep / 2 + 0.15, th = Math.max(2.4, Math.min(4.2, dep - 4.4));
    const tab = (x0: number, y0: number, x1: number, y1: number) => {
      const p = at((x0 + x1) / 2, (y0 + y1) / 2), lx = Math.abs(x1 - x0) + 0.85, ly = Math.abs(y1 - y0) + 0.85;
      P.dark.box(lx, 0.06, ly, TEAK, p[0], FL + 0.72, p[1], angU);
      P.dark.box(Math.max(0.1, lx - 0.25), 0.006, Math.max(0.1, ly - 0.25), 0x2f5a3a, p[0], FL + 0.753, p[1], angU);
      P.dark.box(Math.max(0.1, lx - 0.1), 0.6, Math.max(0.1, ly - 0.1), WOOD, p[0], FL + 0.38, p[1], angU);
      P.solids.push(polySolid(rectPts(p[0], p[1], u[0], u[1], lx / 2, ly / 2), 0.8));
    };
    tab(-tw / 2, yc - th / 2, tw / 2, yc - th / 2);
    tab(-tw / 2, yc + th / 2, tw / 2, yc + th / 2);
    tab(tw / 2, yc - th / 2 + 0.85, tw / 2, yc + th / 2 - 0.85);
    const kit = (x: number, y: number, f: P2, role: Seat['role']) => {
      const s = at(x, y); chair(P, s[0], s[1], f, LEATHER, role === 'chair');
      seat(x, y, f, role);
      const m = at(x + 0, y); const mx = m[0] + f[0] * 0.62, mz = m[1] + f[1] * 0.62;
      P.dark.cyl(0.006, 0.006, 0.3, 0x1b1b1b, mx, FL + 0.9, mz, 4);
      P.dark.box(0.14, 0.05, 0.03, 0xf4f1ea, s[0] + f[0] * 0.95, FL + 0.78, s[1] + f[1] * 0.95, Math.atan2(-f[1], f[0]) + Math.PI / 2);
      P.dark.cyl(0.03, 0.025, 0.1, 0xdfeef2, s[0] + f[0] * 0.55 + u[0] * 0.2, FL + 0.8, s[1] + f[1] * 0.55 + u[1] * 0.2, 6);
    };
    for (let x = -tw / 2 + 0.3; x <= tw / 2 - 0.9; x += 0.9) { kit(x, yc - th / 2 - 0.78, fw, 'member'); kit(x, yc + th / 2 + 0.78, back, 'member'); }
    const ny = Math.max(1, Math.floor((th - 1.4) / 0.9) + 1);
    for (let i = 0; i < ny; i++) { const y = yc + (ny === 1 ? 0 : -((ny - 1) * 0.9) / 2 + i * 0.9); kit(tw / 2 + 0.78, y, ul, i === Math.floor(ny / 2) ? 'chair' : 'member'); }
    // the officials' table across the open end, facing the chair
    const ox = -tw / 2 - 1.5;
    if (ox > -len / 2 + 1.4) {
      const p = at(ox, yc); P.dark.box(0.8, 0.06, 2.2, TEAK, p[0], FL + 0.72, p[1], angU); P.dark.box(0.7, 0.6, 2.1, WOOD, p[0], FL + 0.38, p[1], angU);
      P.solids.push(polySolid(rectPts(p[0], p[1], u[0], u[1], 0.4, 1.1), 0.8));
      for (const q of [-0.5, 0.5]) { const s = at(ox - 0.75, yc + q); chair(P, s[0], s[1], [u[0], u[1]]); seat(ox - 0.75, yc + q, [u[0], u[1]], 'staff'); }
    }
    // the tricolour and a portrait behind the chair, a screen on the far end wall, chairs along the back wall
    const fl = at(len / 2 - 0.5, yc + 1.2);
    P.dark.cyl(0.11, 0.14, 0.06, 0x8a6a2a, fl[0], FL + 0.03, fl[1], 10); P.plain.cyl(0.02, 0.02, 2.3, 0xd9c27a, fl[0], FL + 1.15, fl[1], 6);
    const flag = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.6), new THREE.MeshStandardMaterial({ map: h.tricolour(), side: THREE.DoubleSide, roughness: 0.8 }));
    flag.position.set(fl[0] + n[0] * 0.46, FL + 1.95, fl[1] + n[1] * 0.46); flag.rotation.y = Math.atan2(u[0], u[1]); h.interior.add(flag);
    wallPic(h, portraitTex(seed), at(len / 2 - 0.17, yc), 0, 0.9, 1.15, 2.1, ul);
    const sc = at(-len / 2 + 0.2, yc);
    P.dark.box(0.06, 1.25, 2.2, 0x101216, sc[0], 1.95, sc[1], angU);
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(2.05, 1.1), signMat(['समिति की बैठक जारी है', 'COMMITTEE IN SESSION', 'In camera - no admission'], '#14306a', '#ffffff', 768, 412));
    scr.position.set(sc[0] + u[0] * 0.04, 1.95, sc[1] + u[1] * 0.04); scr.rotation.y = Math.atan2(u[0], u[1]); h.interior.add(scr);
    for (let x = -tw / 2; x <= tw / 2; x += 0.75) { const s = at(x, dep - 0.55); chair(P, s[0], s[1], back, 0x3a3a44); }
    pottedPlant(P, at(-len / 2 + 0.6, dep - 0.6));
  } else if (r.kind === 'library') {
    // shelves along the back wall and the far end wall, free-standing stacks, the reading tables, the issue desk
    const shelf = (a: P2, b: P2, f: P2, two = false) => {
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]), m: P2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], an = Math.atan2(-(b[1] - a[1]), b[0] - a[0]);
      P.dark.box(L, 2.3, two ? 0.6 : 0.4, WOOD, m[0], FL + 1.15, m[1], an);
      P.solids.push(polySolid(rectPts(m[0], m[1], (b[0] - a[0]) / L, (b[1] - a[1]) / L, L / 2, two ? 0.32 : 0.22), 2.3));
      for (const sd of two ? [1, -1] : [1]) {
        const ff: P2 = [f[0] * sd, f[1] * sd];
        for (let row = 0; row < 5; row++) {
          const tex = spineTex((seed + row * 3 + (sd > 0 ? 0 : 1)) % 6).clone(); tex.repeat.set(L / 2.2, 1); tex.needsUpdate = true;
          const pl = new THREE.Mesh(new THREE.PlaneGeometry(L - 0.1, 0.34), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85 }));
          const off = (two ? 0.31 : 0.21);
          pl.position.set(m[0] + ff[0] * off, FL + 0.3 + row * 0.42, m[1] + ff[1] * off); pl.rotation.y = Math.atan2(ff[0], ff[1]);
          h.interior.add(pl);
        }
      }
    };
    shelf(at(-len / 2 + 0.4, dep - 0.35), at(len / 2 - 0.4, dep - 0.35), back);
    shelf(at(len / 2 - 0.35, 1.4), at(len / 2 - 0.35, dep - 0.8), ul);
    for (let x = len * 0.08; x < len / 2 - 1.6; x += 1.9) shelf(at(x, dep * 0.42), at(x, dep - 1.4), [u[0], u[1]], true);
    for (let x = -len / 2 + 3.4; x < len * 0.02 - 1.2; x += 3.1) for (const y of [dep * 0.3, dep * 0.62]) {
      if (y > dep - 1.8) continue;
      const p = at(x, y); P.dark.box(2.4, 0.06, 1.0, TEAK, p[0], FL + 0.72, p[1], angU); P.dark.box(2.3, 0.6, 0.9, WOOD, p[0], FL + 0.38, p[1], angU);
      P.solids.push(polySolid(rectPts(p[0], p[1], u[0], u[1], 1.2, 0.5), 0.8));
      P.dark.cyl(0.07, 0.09, 0.02, 0xb8913e, p[0], FL + 0.76, p[1], 8); P.dark.cyl(0.01, 0.01, 0.3, 0xb8913e, p[0], FL + 0.9, p[1], 4);
      P.glass.box(0.34, 0.08, 0.16, 0x1f6a3a, p[0], FL + 1.06, p[1], angU);
      for (const q of [-0.6, 0.6]) for (const sd of [-1, 1]) {
        const s = at(x + q, y + sd * 0.85), f: P2 = sd < 0 ? fw : back; chair(P, s[0], s[1], f, 0x5a3a24);
        seat(x + q, y + sd * 0.85, f, rnd() < 0.6 ? 'member' : rnd() < 0.5 ? 'staff' : 'civil');
        const b = at(x + q, y + sd * 0.25); P.dark.box(0.22, 0.03, 0.3, [0x7a2430, 0x2c4a6e, 0xe8dcc0][Math.floor(rnd() * 3)], b[0], FL + 0.765, b[1], angU + rnd() * 0.4 - 0.2);
      }
    }
    const dk = at(-len / 2 + 1.4, 1.4); P.dark.box(2.2, 1.05, 0.7, TEAK, dk[0], FL + 0.52, dk[1], angU);
    P.solids.push(polySolid(rectPts(dk[0], dk[1], u[0], u[1], 1.1, 0.35), 1.05));
    const mo = at(-len / 2 + 1.1, 1.5); P.dark.box(0.45, 0.3, 0.04, 0x15181c, mo[0], FL + 1.25, mo[1], angU);
    r.stand.push({ p: at(-len / 2 + 1.4, 2.15), f: back });
    const sg = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.5), signMat(['कृपया शांति बनाए रखें', 'SILENCE PLEASE'], '#1f3d2e', '#f0d68a', 640, 200));
    const sgp = at(-len / 2 + 0.18, dep / 2); sg.position.set(sgp[0], 2.5, sgp[1]); sg.rotation.y = Math.atan2(u[0], u[1]); h.interior.add(sg);
  } else if (r.kind === 'cafeteria') {
    // the serving counter along the back wall: steel top, sneeze glass, the day's dishes; tea urns behind
    const cl = len * 0.55, cp = at(len * 0.12, dep - 1.25);
    P.dark.box(cl, 0.95, 0.7, 0x6b4426, cp[0], FL + 0.47, cp[1], angU);
    P.plain.box(cl + 0.05, 0.04, 0.78, STEEL, cp[0], FL + 0.97, cp[1], angU);
    P.glass.box(cl, 0.22, 0.015, 0xcfe3ea, cp[0] - n[0] * 0.3, FL + 1.42, cp[1] - n[1] * 0.3, angU);   // sneeze glass, above the dishes
    P.solids.push(polySolid(rectPts(cp[0], cp[1], u[0], u[1], cl / 2, 0.4), 1.0));
    const dish = [0xe0b23a, 0xf4f0e6, 0x4f7a2a, 0xd9782a, 0x8a3a1a, 0xf1d27a];
    for (let i = 0, x = len * 0.12 - cl / 2 + 0.35; x < len * 0.12 + cl / 2 - 0.3; x += 0.55, i++) {
      const p = at(x, dep - 1.2); P.plain.box(0.48, 0.08, 0.34, STEEL, p[0], FL + 1.03, p[1], angU);
      P.plain.box(0.42, 0.02, 0.28, dish[i % dish.length], p[0], FL + 1.07, p[1], angU);
    }
    for (let x = len * 0.12 - cl / 2 + 0.4; x < len * 0.12 + cl / 2; x += 1.1) {
      const p = at(x, dep - 0.35); P.plain.cyl(0.16, 0.16, 0.5, STEEL, p[0], FL + 1.2, p[1], 12); P.dark.box(0.6, 0.9, 0.5, 0x4a2c16, p[0], FL + 0.45, p[1], angU);
    }
    for (const q of [-0.4, 0.4]) r.stand.push({ p: at(len * 0.12 + q * cl / 2, dep - 0.62), f: back });
    const mb = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 1.1), signMat(['आज का भोजन', "TODAY'S MENU", 'Veg Thali · Masala Dosa · Rajma Chawal', 'Samosa · Masala Chai · Filter Coffee'], '#1e2a22', '#f6e7b0', 900, 380));
    const mbp = at(len * 0.12, dep - 0.18); mb.position.set(mbp[0], 2.55, mbp[1]); mb.rotation.y = Math.atan2(-n[0], -n[1]); h.interior.add(mb);
    // tables of four
    for (let x = -len / 2 + 1.6; x < len / 2 - 1.2; x += 2.5) for (let y = 2.2; y < dep - 2.9; y += 2.4) {
      const p = at(x, y); P.dark.box(0.9, 0.05, 0.9, 0xd9cfb5, p[0], FL + 0.74, p[1], angU); P.dark.cyl(0.05, 0.05, 0.7, 0x333333, p[0], FL + 0.36, p[1], 6);
      P.solids.push(polySolid(rectPts(p[0], p[1], u[0], u[1], 0.45, 0.45), 0.8));
      const fs: [number, number, P2][] = [[-0.8, 0, [u[0], u[1]]], [0.8, 0, ul], [0, -0.8, fw], [0, 0.8, back]];
      for (const [ox, oy, f] of fs) {
        const s = at(x + ox, y + oy); chair(P, s[0], s[1], f, 0x7a5232);
        const roll = rnd(); seat(x + ox, y + oy, f, roll < 0.55 ? 'member' : roll < 0.8 ? 'staff' : 'civil');
      }
      if (rnd() < 0.7) { const g = at(x + 0.15, y - 0.1); P.dark.cyl(0.035, 0.03, 0.1, 0xe8e0d0, g[0], FL + 0.82, g[1], 6); }
    }
    const wc = at(-len / 2 + 0.5, dep - 0.6); P.plain.box(0.45, 1.3, 0.45, 0xe6e9ec, wc[0], FL + 0.65, wc[1], angU); P.glass.cyl(0.14, 0.14, 0.4, 0x9fc6e0, wc[0], FL + 1.5, wc[1], 10);
    pottedPlant(P, at(len / 2 - 0.6, 0.7));
  } else if (r.kind === 'press') {
    // a wall of screens, rows of desks facing it, laptops
    for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) {
      const p = at(-1.6 + i * 1.6, dep - 0.2), y = 1.6 + j * 0.92;
      P.dark.box(1.5, 0.86, 0.06, 0x101216, p[0], y, p[1], angU);
      const s = new THREE.Mesh(new THREE.PlaneGeometry(1.42, 0.8), new THREE.MeshStandardMaterial({ map: screenTex(i + j * 3 + seed), emissive: 0xffffff, emissiveIntensity: 0.35, emissiveMap: screenTex(i + j * 3 + seed), roughness: 0.3 }));
      s.position.set(p[0] - n[0] * 0.035, y, p[1] - n[1] * 0.035); s.rotation.y = Math.atan2(-n[0], -n[1]); h.interior.add(s);
    }
    for (let y = 1.7; y < dep - 1.6; y += 1.8) {
      const p = at(0, y + 0.3); P.dark.box(len - 1.8, 0.05, 0.6, 0xd9cfb5, p[0], FL + 0.74, p[1], angU); P.dark.box(len - 1.9, 0.68, 0.05, 0x444a52, p[0] + n[0] * 0.27, FL + 0.38, p[1] + n[1] * 0.27, angU);
      P.solids.push(polySolid(rectPts(p[0], p[1], u[0], u[1], (len - 1.8) / 2, 0.3), 0.8));
      for (let x = -len / 2 + 1.4; x < len / 2 - 1.1; x += 1.0) {
        const s = at(x, y - 0.35); chair(P, s[0], s[1], fw, 0x2a2f38);
        if (rnd() < 0.8) seat(x, y - 0.35, fw, 'civil');
        const l = at(x, y + 0.3); P.dark.box(0.34, 0.02, 0.24, 0x2a2d33, l[0], FL + 0.775, l[1], angU);
        const sc = at(x, y + 0.42); P.dark.box(0.34, 0.22, 0.015, 0x1b1e24, sc[0], FL + 0.88, sc[1], angU, -0.25);
      }
    }
    const nb = at(len / 2 - 0.17, dep / 2); P.dark.box(0.03, 1.1, 1.8, 0x8a6a44, nb[0], 1.7, nb[1], angU);
  } else if (r.kind === 'lounge') {
    // sofa sets around low tables, armchairs, side lamps, a newspaper rack
    const groups = Math.max(1, Math.floor((len - 0.6) / 4.4));
    for (let gI = 0; gI < groups; gI++) {
      const x = -len / 2 + (len / groups) * (gI + 0.5), y = dep * 0.55;
      const t = at(x, y); P.dark.box(1.2, 0.4, 0.7, TEAK, t[0], FL + 0.2, t[1], angU);
      P.solids.push(polySolid(rectPts(t[0], t[1], u[0], u[1], 0.6, 0.35), 0.45));
      const sofa = (cx: number, cy: number, f: P2, wid: number) => {
        const p = at(cx, cy), a = Math.atan2(-f[1], f[0]);
        P.dark.box(0.85, 0.42, wid, 0xe8dcc0, p[0], FL + 0.21, p[1], a);
        P.dark.box(0.2, 0.8, wid, 0xe8dcc0, p[0] - f[0] * 0.38, FL + 0.5, p[1] - f[1] * 0.38, a);
        P.solids.push(polySolid(rectPts(p[0], p[1], f[0], f[1], 0.45, wid / 2), 0.7));
      };
      sofa(x, y + 1.35, back, 2.1); sofa(x - 1.35, y, [u[0], u[1]], 0.9); sofa(x + 1.35, y, ul, 0.9);
      for (const q of [-0.6, 0, 0.6]) if (rnd() < 0.6) seat(x + q, y + 1.12, back, 'member', true);
      if (rnd() < 0.6) seat(x - 1.12, y, [u[0], u[1]], 'member', true);
      if (rnd() < 0.5) seat(x + 1.12, y, ul, rnd() < 0.7 ? 'member' : 'civil', true);
      const lp = at(x + 1.4, y + 1.45); P.dark.cyl(0.02, 0.02, 1.4, 0x8a6a2a, lp[0], FL + 0.7, lp[1], 5); P.plain.cyl(0.14, 0.2, 0.26, 0xf3ead6, lp[0], FL + 1.45, lp[1], 10);
    }
    r.stand.push({ p: at(-len / 2 + 1.2, 1.1), f: fw });
    wallPic(h, h.painting(40 + seed), at(0, dep - 0.17), 0, 2.2, 1.35, 2.1, back);
    const nr = at(len / 2 - 0.5, 0.9); P.dark.box(0.4, 1.0, 0.8, WOOD, nr[0], FL + 0.5, nr[1], angU);
    pottedPlant(P, at(len / 2 - 0.6, dep - 0.6)); pottedPlant(P, at(-len / 2 + 0.6, dep - 0.6));
  } else {
    // washrooms: a vanity with basins and a mirror along the back wall, cubicles at the far end, urinals for gents
    const vl = Math.min(len - 1.8, 2.6), vp = at(-len / 2 + 0.3 + vl / 2, dep - 0.35);
    P.plain.box(vl, 0.1, 0.55, 0x2b2b2b, vp[0], FL + 0.85, vp[1], angU);
    for (let x = -vl / 2 + 0.4; x < vl / 2; x += 0.8) { const b = at(-len / 2 + 0.3 + vl / 2 + x, dep - 0.35); P.plain.cyl(0.18, 0.15, 0.08, 0xf4f4f2, b[0], FL + 0.92, b[1], 12); }
    P.glass.box(vl, 0.9, 0.02, 0xbfd3dc, vp[0] + n[0] * 0.26, FL + 1.55, vp[1] + n[1] * 0.26, angU);
    P.solids.push(polySolid(rectPts(vp[0], vp[1], u[0], u[1], vl / 2, 0.3), 0.95));
    const cx = len / 2 - 0.75;
    for (let y = 0.4; y + 1.2 < Math.min(dep - 0.2, 6); y += 1.3) {
      const a = at(cx, y + 1.2); P.plain.box(1.5, 2.1, 0.04, 0xa9b4bb, a[0], FL + 1.15, a[1], angU);
      const dr = at(cx - 0.75, y + 0.6); P.plain.box(0.04, 1.9, 1.1, 0x8e9aa2, dr[0], FL + 1.05, dr[1], angU);
      const wc = at(cx + 0.2, y + 0.6); P.plain.box(0.6, 0.4, 0.4, 0xf4f4f2, wc[0], FL + 0.2, wc[1], angU);
    }
    if (r.kind === 'gents') for (let y = 1.3; y < Math.min(dep - 1.0, 4.2); y += 0.7) { const p = at(-len / 2 + 0.33, y); P.plain.box(0.3, 0.6, 0.35, 0xf4f4f2, p[0], FL + 0.75, p[1], angU); }
  }
}
