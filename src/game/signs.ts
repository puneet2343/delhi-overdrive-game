import * as THREE from 'three';
import { Builder } from './util';
import type { World, GEdge } from './world';

/** Delhi-style green direction boards (white border + white text) before big junctions. */
const CELL_W = 512, CELL_H = 200, COLS = 4, ROWS = 10;

interface Sign { x: number; z: number; ang: number; lines: { arrow: string; name: string }[] }

function short(n: string) {
  return n.replace(/\bMarg\b/, 'Marg').replace(/Road Flyover/, 'Flyover').slice(0, 26);
}

export function buildSigns(world: World, maxSigns = 160): THREE.Group {
  const group = new THREE.Group();
  const signs: Sign[] = [];
  const near = (x: number, z: number) => signs.some((s) => Math.hypot(s.x - x, s.z - z) < 55);
  const adj = new Map<number, GEdge[]>();
  for (const e of world.edges) for (const id of [e.a, e.b]) { let l = adj.get(id); if (!l) adj.set(id, l = []); l.push(e); }
  for (const node of world.nodes) {
    const touching = adj.get(node.id) ?? [];
    if (touching.length < 3) continue;
    for (const inc of touching) {
      if (!inc.major || inc.bridge || inc.len < 45) continue;
      const toNode = inc.b === node.id;
      if (!toNode && inc.oneway) continue;
      // direction of travel just before the node
      const pts = toNode ? inc.pts : [...inc.pts].reverse();
      const n = pts.length, p1 = pts[n - 1];
      let dx = 0, dz = 0, back = 0, i = n - 1;
      while (i > 0 && back < 30) { back += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); i--; }
      dx = p1[0] - pts[i][0]; dz = p1[1] - pts[i][1];
      const l = Math.hypot(dx, dz); if (l < 12) continue;
      dx /= l; dz /= l;
      const heading = Math.atan2(dz, dx);
      const lines: Sign['lines'] = [];
      const seen = new Set<string>();
      for (const out of touching) {
        if (out === inc || !out.name) continue;
        const fromNode = out.a === node.id;
        if (!fromNode && out.oneway) continue;
        const op = fromNode ? out.pts : [...out.pts].reverse();
        const q = op[Math.min(op.length - 1, 1)];
        let d = Math.atan2(q[1] - op[0][1], q[0] - op[0][0]) - heading;
        d = Math.atan2(Math.sin(d), Math.cos(d));
        if (Math.abs(d) > 2.6) continue;
        const arrow = Math.abs(d) < 0.6 ? '↑' : d < 0 ? '←' : '→';
        const nm = short(out.name);
        if (seen.has(nm)) continue;
        seen.add(nm);
        lines.push({ arrow, name: nm });
      }
      if (!lines.length || (lines.length === 1 && lines[0].name === short(inc.name))) continue;
      lines.sort((a, b) => '←↑→'.indexOf(a.arrow) - '←↑→'.indexOf(b.arrow));
      const off = inc.w / 2 + 1.6;
      const bk = Math.min(35, inc.len * 0.5);
      const x = p1[0] - dx * bk + dz * off, z = p1[1] - dz * bk - dx * off;   // left kerb, before the junction
      if (near(x, z) || world.solidAt(x, z, 0.6)) continue;
      signs.push({ x, z, ang: heading, lines: lines.slice(0, 3) });
      if (signs.length >= maxSigns) break;
    }
    if (signs.length >= maxSigns) break;
  }

  const poles = new Builder();
  const perAtlas = COLS * ROWS;
  for (let a = 0; a * perAtlas < signs.length; a++) {
    const list = signs.slice(a * perAtlas, (a + 1) * perAtlas);
    const cv = document.createElement('canvas');
    cv.width = CELL_W * COLS; cv.height = CELL_H * ROWS;
    const g = cv.getContext('2d')!;
    const pos: number[] = [], uv: number[] = [], nor: number[] = [];
    list.forEach((s, k) => {
      const cx = (k % COLS) * CELL_W, cy = Math.floor(k / COLS) * CELL_H;
      g.fillStyle = '#0b6b3a'; g.fillRect(cx, cy, CELL_W, CELL_H);
      g.strokeStyle = '#f4f4f4'; g.lineWidth = 7; g.strokeRect(cx + 9, cy + 9, CELL_W - 18, CELL_H - 18);
      g.fillStyle = '#ffffff'; g.textBaseline = 'middle';
      const lh = (CELL_H - 36) / s.lines.length;
      s.lines.forEach((ln, j) => {
        const y = cy + 18 + lh * (j + 0.5);
        g.font = `bold ${Math.min(44, lh * 0.7)}px Arial, sans-serif`;
        g.fillText(ln.arrow, cx + 26, y);
        g.font = `bold ${Math.min(38, lh * 0.62)}px Arial, sans-serif`;
        g.fillText(ln.name, cx + 80, y, CELL_W - 110);
      });
      // quad facing the drivers (normal = -travel direction)
      const W = 5.6, H = 2.2, y0 = 3.2;
      const fx = -Math.cos(s.ang), fz = -Math.sin(s.ang);       // facing
      const rx = fz, rz = -fx;                                     // viewer's right (text reads left to right)
      const L = [s.x - rx * W / 2, s.z - rz * W / 2], R = [s.x + rx * W / 2, s.z + rz * W / 2];
      const u0 = cx / cv.width, u1 = (cx + CELL_W) / cv.width;
      const v0 = 1 - (cy + CELL_H) / cv.height, v1 = 1 - cy / cv.height;
      const P = [[L[0], y0, L[1], u0, v0], [R[0], y0, R[1], u1, v0], [R[0], y0 + H, R[1], u1, v1], [L[0], y0 + H, L[1], u0, v1]];
      for (const idx of [0, 1, 2, 0, 2, 3]) { const p = P[idx]; pos.push(p[0], p[1], p[2]); uv.push(p[3], p[4]); nor.push(fx, 0, fz); }
      // back panel + two poles
      poles.box(W + 0.1, H + 0.1, 0.08, 0x5d6164, s.x - fx * 0.06, y0 + H / 2, s.z - fz * 0.06, -Math.atan2(rz, rx));
      for (const sd of [-1, 1]) {
        const px = s.x + rx * (W / 2 - 0.5) * sd - fx * 0.15, pz = s.z + rz * (W / 2 - 0.5) * sd - fz * 0.15;
        poles.cyl(0.07, 0.09, y0 + H, 0x8a8f93, px, (y0 + H) / 2, pz, 6);
      }
      world.addSolid({ kind: 'circle', x: s.x, z: s.z, r: 0.25 });
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
    group.add(new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, metalness: 0.05 })));
  }
  if (poles.parts.length) group.add(poles.mesh());
  (group.userData as { count: number }).count = signs.length;
  return group;
}
