import * as THREE from 'three';
import { Builder } from './util';
import type { World, GEdge } from './world';

/* Delhi-style road signage, all green with white text, Hindi above English:
   - direction boards on the kerb before junctions,
   - big overhead gantry boards across wide roads,
   - small road-name boards on poles at street corners,
   - a large "Connaught Place" location board near the start. */

const HINDI: Record<string, string> = {
  'Connaught Place': 'कनॉट प्लेस', 'Inner Circle': 'इनर सर्कल', 'Middle Circle': 'मिडिल सर्कल', 'Outer Circle': 'आउटर सर्कल',
  'Janpath': 'जनपथ', 'Sansad Marg': 'संसद मार्ग', 'Tolstoy Marg': 'टॉलस्टॉय मार्ग', 'Kasturba Gandhi Marg': 'कस्तूरबा गांधी मार्ग',
  'Barakhamba Road': 'बाराखंभा रोड', 'Chelmsford Road': 'चेम्सफोर्ड रोड', 'Baba Kharak Singh Marg': 'बाबा खड़क सिंह मार्ग',
  'Shaheed Bhagat Singh Marg': 'शहीद भगत सिंह मार्ग', 'Bangla Sahib Road': 'बंगला साहिब रोड', 'Jai Singh Road': 'जय सिंह रोड',
  'Vivekanand Marg': 'विवेकानंद मार्ग', 'Deen Dayal Upadhyay Road': 'दीन दयाल उपाध्याय मार्ग', 'Deen Dayal Upadhyaya Marg': 'दीन दयाल उपाध्याय मार्ग',
  'Panchkuian Road': 'पंचकुइयां रोड', 'Minto Road': 'मिंटो रोड', 'Kartavya Path': 'कर्तव्य पथ', 'India Gate': 'इंडिया गेट',
  'Rajiv Chowk': 'राजीव चौक', 'Mandi House': 'मंडी हाउस', 'Ashoka Road': 'अशोक रोड', 'Firozshah Road': 'फिरोजशाह रोड',
  'Copernicus Marg': 'कोपरनिकस मार्ग', 'Tilak Marg': 'तिलक मार्ग', 'Bhagwan Das Road': 'भगवान दास रोड', 'Mathura Road': 'मथुरा रोड',
  'Akbar Road': 'अकबर रोड', 'Man Singh Road': 'मान सिंह रोड', 'Shahjahan Road': 'शाहजहां रोड', 'Hanuman Road': 'हनुमान रोड',
  'Maharaja Ranjeet Singh Marg': 'महाराजा रणजीत सिंह मार्ग', 'Shivaji Flyover': 'शिवाजी फ्लाईओवर', 'Atul Grove Road': 'अतुल ग्रोव रोड',
  'Basant Road': 'बसंत रोड', 'Jantar Mantar Road': 'जंतर मंतर रोड', 'Pandit Pant Marg': 'पंडित पंत मार्ग', 'Rajendra Prasad Road': 'राजेंद्र प्रसाद रोड',
  'Raisina Road': 'रायसीना रोड', 'Krishna Menon Marg': 'कृष्ण मेनन मार्ग', 'Purana Qila Road': 'पुराना किला रोड', 'Bhairon Marg': 'भैरों मार्ग',
  'Bahadur Shah Zafar Marg': 'बहादुर शाह ज़फ़र मार्ग', 'Ring Road': 'रिंग रोड', 'Pragati Maidan': 'प्रगति मैदान', 'ITO': 'आई.टी.ओ.',
  'Netaji Subhash Marg': 'नेताजी सुभाष मार्ग', 'Asaf Ali Road': 'आसफ़ अली रोड', 'Jawaharlal Nehru Marg': 'जवाहरलाल नेहरू मार्ग',
  'Rani Jhansi Road': 'रानी झांसी रोड', 'Mother Teresa Crescent': 'मदर टेरेसा क्रिसेंट', 'Talkatora Road': 'तालकटोरा रोड',
  'New Delhi': 'नई दिल्ली', 'Parliament House': 'संसद भवन', 'Rashtrapati Bhavan': 'राष्ट्रपति भवन', 'Red Fort': 'लाल किला',
};
const hi = (n: string) => HINDI[n] ?? (n.startsWith('Radial Road ') ? 'रेडियल रोड ' + n.slice(12) : '');
const HFONT = '"Nirmala UI", "Noto Sans Devanagari", Mangal, "Kohinoor Devanagari", sans-serif';
const EFONT = 'Arial, "Helvetica Neue", sans-serif';
const GREEN = '#0a6a3c';

const short = (n: string) => n.replace(/Road Flyover/, 'Flyover').slice(0, 28);

/** One canvas atlas of equal cells; each board draws into a cell and gets a textured quad. */
export class Atlas {
  readonly cv = document.createElement('canvas');
  readonly g: CanvasRenderingContext2D;
  readonly pos: number[] = []; readonly uv: number[] = []; readonly nor: number[] = [];
  private n = 0;
  /** cells already drawn, by content key: identical boards share one cell (one picture, many quads) */
  private cells = new Map<string, number>();
  constructor(readonly cw: number, readonly ch: number, readonly cols: number, readonly rows: number) {
    this.cv.width = cw * cols; this.cv.height = ch * rows;
    this.g = this.cv.getContext('2d')!;
  }
  get full() { return this.n >= this.cols * this.rows; }
  /** Does a board with this content key already have a cell here? */
  has(key: string) { return this.cells.has(key); }
  /** Draw a cell and place it as a quad centred at (x, yMid, z), facing (fx, fz), w x h metres.
   *  With a key, a board already drawn with the same key reuses its cell (same picture, no extra texture memory). */
  add(draw: (g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) => void, x: number, y0: number, z: number, fx: number, fz: number, w: number, h: number, key?: string) {
    let k = key !== undefined ? this.cells.get(key) : undefined;
    const fresh = k === undefined;
    if (k === undefined) { k = this.n++; if (key !== undefined) this.cells.set(key, k); }
    const cx = (k % this.cols) * this.cw, cy = Math.floor(k / this.cols) * this.ch;
    if (fresh) {
      this.g.save(); this.g.beginPath(); this.g.rect(cx, cy, this.cw, this.ch); this.g.clip();
      draw(this.g, cx, cy, this.cw, this.ch);
      this.g.restore();
    }
    const rx = fz, rz = -fx;   // viewer's right
    const L = [x - rx * w / 2, z - rz * w / 2], R = [x + rx * w / 2, z + rz * w / 2];
    const u0 = cx / this.cv.width, u1 = (cx + this.cw) / this.cv.width, v0 = 1 - (cy + this.ch) / this.cv.height, v1 = 1 - cy / this.cv.height;
    const P = [[L[0], y0, L[1], u0, v0], [R[0], y0, R[1], u1, v0], [R[0], y0 + h, R[1], u1, v1], [L[0], y0 + h, L[1], u0, v1]];
    for (const i of [0, 1, 2, 0, 2, 3]) { const p = P[i]; this.pos.push(p[0], p[1], p[2]); this.uv.push(p[3], p[4]); this.nor.push(fx, 0, fz); }
  }
  mesh(): THREE.Mesh | null {
    if (!this.n) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    // only the rows in use go to the graphics chip (a part-filled atlas was uploaded whole, empty rows and all)
    const used = Math.ceil(this.n / this.cols) * this.ch;
    let cv: HTMLCanvasElement = this.cv;
    if (used < this.cv.height) {
      cv = document.createElement('canvas'); cv.width = this.cv.width; cv.height = used;
      cv.getContext('2d')!.drawImage(this.cv, 0, 0);
      const s = this.cv.height / used;
      for (let i = 1; i < this.uv.length; i += 2) this.uv[i] = 1 - (1 - this.uv[i]) * s;
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    }
    this.cv.width = this.cv.height = 1;   // the big drawing canvas is no longer needed
    const tex = new THREE.CanvasTexture(cv);
    tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 16; tex.generateMipmaps = true;   // sharp at grazing angles
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, metalness: 0.05, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.12 }));
    m.receiveShadow = true;
    return m;
  }
}

/** Green board with border; lines = destinations (arrow + Hindi + English). */
function drawDirection(lines: { arrow: string; name: string }[]) {
  return (g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) => {
    g.fillStyle = GREEN; g.fillRect(x, y, w, h);
    g.strokeStyle = '#f5f5f5'; g.lineWidth = 8; g.strokeRect(x + 10, y + 10, w - 20, h - 20);
    const lh = (h - 40) / lines.length;
    lines.forEach((ln, j) => {
      const cy = y + 20 + lh * j, hiName = hi(ln.name);
      if (j > 0) { g.fillStyle = 'rgba(255,255,255,.55)'; g.fillRect(x + 26, cy, w - 52, 2); }
      g.fillStyle = '#fff'; g.textBaseline = 'middle';
      g.font = `bold ${Math.min(70, lh * 0.62)}px ${EFONT}`;
      const ax = ln.arrow === '→' ? x + w - 80 : x + 30;
      g.fillText(ln.arrow, ax, cy + lh / 2);
      const tx = ln.arrow === '→' ? x + 34 : x + 104, tw = w - 150;
      if (hiName) {
        g.font = `bold ${Math.min(44, lh * 0.36)}px ${HFONT}`; g.fillText(hiName, tx, cy + lh * 0.3, tw);
        g.font = `bold ${Math.min(46, lh * 0.36)}px ${EFONT}`; g.fillText(short(ln.name), tx, cy + lh * 0.72, tw);
      } else { g.font = `bold ${Math.min(52, lh * 0.45)}px ${EFONT}`; g.fillText(short(ln.name), tx, cy + lh / 2, tw); }
    });
  };
}
function drawName(name: string) {
  return (g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) => {
    g.fillStyle = GREEN; g.fillRect(x, y, w, h);
    g.strokeStyle = '#f5f5f5'; g.lineWidth = 6; g.strokeRect(x + 7, y + 7, w - 14, h - 14);
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    const hn = hi(name);
    if (hn) {
      g.font = `bold 40px ${HFONT}`; g.fillText(hn, x + w / 2, y + h * 0.33, w - 30);
      g.font = `bold 40px ${EFONT}`; g.fillText(name.toUpperCase(), x + w / 2, y + h * 0.7, w - 30);
    } else { g.font = `bold 46px ${EFONT}`; g.fillText(name.toUpperCase(), x + w / 2, y + h / 2, w - 30); }
    g.textAlign = 'start';
  };
}
function drawPlace(en: string, hiText: string, sub: string) {
  return (g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) => {
    g.fillStyle = GREEN; g.fillRect(x, y, w, h);
    g.strokeStyle = '#f5f5f5'; g.lineWidth = 10; g.strokeRect(x + 14, y + 14, w - 28, h - 28);
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = `bold 70px ${HFONT}`; g.fillText(hiText, x + w / 2, y + h * 0.3, w - 60);
    g.font = `bold 76px ${EFONT}`; g.fillText(en, x + w / 2, y + h * 0.58, w - 60);
    g.font = `600 34px ${EFONT}`; g.fillText(sub, x + w / 2, y + h * 0.82, w - 60);
    g.textAlign = 'start';
  };
}

export function buildSigns(world: World, maxSigns = 170): THREE.Group {
  const group = new THREE.Group();
  const metal = new Builder();
  const placed: { x: number; z: number }[] = [];
  const near = (x: number, z: number, d: number) => placed.some((s) => Math.hypot(s.x - x, s.z - z) < d);
  const adj = new Map<number, GEdge[]>();
  for (const e of world.edges) for (const id of [e.a, e.b]) { let l = adj.get(id); if (!l) adj.set(id, l = []); l.push(e); }
  const dirAtlas: Atlas[] = [new Atlas(640, 320, 4, 8)];
  const nameAtlas: Atlas[] = [new Atlas(512, 160, 4, 16)];
  const cell = (list: Atlas[], mk: () => Atlas) => { let a = list[list.length - 1]; if (a.full) list.push(a = mk()); return a; };
  let count = 0, gantries = 0;

  /* --- direction boards + gantries before junctions --- */
  for (const node of world.nodes) {
    const touching = adj.get(node.id) ?? [];
    if (touching.length < 3) continue;
    for (const inc of touching) {
      if (count >= maxSigns) break;
      if (!inc.major || inc.bridge || inc.len < 45) continue;
      const toNode = inc.b === node.id;
      if (!toNode && inc.oneway) continue;
      const pts = toNode ? inc.pts : [...inc.pts].reverse();
      const n = pts.length, p1 = pts[n - 1];
      let back = 0, i = n - 1;
      while (i > 0 && back < 30) { back += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]); i--; }
      let dx = p1[0] - pts[i][0], dz = p1[1] - pts[i][1];
      const l = Math.hypot(dx, dz); if (l < 12) continue;
      dx /= l; dz /= l;
      const heading = Math.atan2(dz, dx);
      const lines: { arrow: string; name: string }[] = [];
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
        if (seen.has(out.name)) continue;
        seen.add(out.name); lines.push({ arrow, name: out.name });
      }
      if (!lines.length || (lines.length === 1 && lines[0].name === inc.name)) continue;
      lines.sort((a, b) => '←↑→'.indexOf(a.arrow) - '←↑→'.indexOf(b.arrow));
      const bk = Math.min(40, inc.len * 0.55);
      const fx = -dx, fz = -dz;    // boards face the oncoming drivers
      const rx = fz, rz = -fx;
      const wide = inc.w >= 12 && gantries < 40 && inc.len > 80;
      if (wide) {
        // overhead gantry across the carriageway: two posts + a lattice beam + board over the lanes
        const cx = p1[0] - dx * bk, cz = p1[1] - dz * bk;
        if (near(cx, cz, 120)) continue;
        const span = inc.w + 2.4, W = Math.min(inc.w * 0.8, 11), Hb = W * 0.42, y0 = 6.2;
        const bx = cx + dz * (inc.oneway ? 0 : inc.w * 0.22), bz = cz - dx * (inc.oneway ? 0 : inc.w * 0.22);   // over our (left) lanes
        cell(dirAtlas, () => new Atlas(640, 320, 4, 8)).add(drawDirection(lines.slice(0, 3)), bx + fx * 0.12, y0, bz + fz * 0.12, fx, fz, W, Hb);
        metal.box(W + 0.15, Hb + 0.15, 0.1, 0x5a5f63, bx, y0 + Hb / 2, bz, -Math.atan2(rz, rx));
        for (const sd of [-1, 1]) {
          const px = cx + rx * (span / 2) * sd, pz = cz + rz * (span / 2) * sd;
          metal.cyl(0.18, 0.22, y0 + Hb + 0.6, 0x8f969b, px, (y0 + Hb + 0.6) / 2, pz, 10);
          world.addSolid({ kind: 'circle', x: px, z: pz, r: 0.35, mat: 'metal' });
        }
        for (const yy of [y0 + Hb + 0.35, y0 - 0.15]) metal.box(span, 0.16, 0.16, 0x8f969b, cx, yy, cz, -Math.atan2(rz, rx));
        gantries++;
      } else {
        const off = inc.w / 2 + 1.7;
        const x = p1[0] - dx * bk + dz * off, z = p1[1] - dz * bk - dx * off;   // left kerb (India drives on the left)
        if (near(x, z, 55) || world.solidAt(x, z, 0.6)) continue;
        const nl = Math.min(3, lines.length), W = 4.6, Hb = 1.15 + nl * 0.85, y0 = 2.6;
        cell(dirAtlas, () => new Atlas(640, 320, 4, 8)).add(drawDirection(lines.slice(0, 3)), x, y0, z, fx, fz, W, Hb);
        metal.box(W + 0.1, Hb + 0.1, 0.08, 0x5a5f63, x - fx * 0.06, y0 + Hb / 2, z - fz * 0.06, -Math.atan2(rz, rx));
        for (const sd of [-1, 1]) metal.cyl(0.07, 0.09, y0 + Hb, 0x8f969b, x + rx * (W / 2 - 0.5) * sd - fx * 0.15, (y0 + Hb) / 2, z + rz * (W / 2 - 0.5) * sd - fz * 0.15, 6);
        world.addSolid({ kind: 'circle', x, z, r: 0.25, mat: 'metal' });
      }
      placed.push({ x: p1[0] - dx * bk, z: p1[1] - dz * bk });
      count++;
    }
    if (count >= maxSigns) break;
  }

  /* --- road-name boards on corner poles (two-sided) --- */
  let names = 0;
  const namePlaced: { x: number; z: number; n: string }[] = [];
  for (const node of world.nodes) {
    if (names >= 260) break;
    const touching = (adj.get(node.id) ?? []).filter((e) => e.name && !e.bridge);
    if (touching.length < 2) continue;
    const distinct = [...new Set(touching.map((e) => e.name))];
    if (distinct.length < 2) continue;
    for (const e of touching.slice(0, 2)) {
      const fromNode = e.a === node.id;
      const op = fromNode ? e.pts : [...e.pts].reverse();
      const q = op[Math.min(op.length - 1, 1)];
      let dx = q[0] - op[0][0], dz = q[1] - op[0][1]; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      const along = Math.min(14, e.len * 0.4), off = e.w / 2 + 1.3;
      const x = op[0][0] + dx * along + dz * off, z = op[0][1] + dz * along - dx * off;
      if (namePlaced.some((s) => s.n === e.name && Math.hypot(s.x - x, s.z - z) < 160)) continue;
      if (world.solidAt(x, z, 0.5)) continue;
      namePlaced.push({ x, z, n: e.name });
      // board runs along the road (readable from both directions)
      const fx = dz, fz = -dx, W = 1.9, Hb = 0.6, y0 = 2.5;
      const a = cell(nameAtlas, () => new Atlas(512, 160, 4, 16));
      a.add(drawName(e.name), x + fx * 0.03, y0, z + fz * 0.03, fx, fz, W, Hb);
      const b2 = cell(nameAtlas, () => new Atlas(512, 160, 4, 16));
      b2.add(drawName(e.name), x - fx * 0.03, y0, z - fz * 0.03, -fx, -fz, W, Hb);
      metal.box(W + 0.06, Hb + 0.06, 0.04, 0x5a5f63, x, y0 + Hb / 2, z, -Math.atan2(dz, dx));
      metal.cyl(0.045, 0.05, y0 + Hb, 0x8f969b, x - dx * (W / 2 + 0.05), (y0 + Hb) / 2, z - dz * (W / 2 + 0.05), 6);
      names++;
    }
  }

  for (const a of [...dirAtlas, ...nameAtlas]) { const m = a.mesh(); if (m) group.add(m); }
  if (metal.parts.length) { const m = metal.mesh(); m.castShadow = true; group.add(m); }
  (group.userData as { count: number }).count = count + names;
  return group;
}

/** Big green "Connaught Place" location board, placed down the road in front of the start. */
export function buildPlaceBoard(world: World, at: { x: number; z: number; fx: number; fz: number },
  text: [string, string, string] = ['CONNAUGHT PLACE', 'कनॉट प्लेस', 'Rajiv Chowk · New Delhi']): THREE.Group {
  const group = new THREE.Group(), metal = new Builder(), atlas = new Atlas(1024, 512, 2, 1);
  const { x, z, fx, fz } = at;
  const W = 7.2, Hb = 3.6, y0 = 2.8, rx = fz, rz = -fx;
  const draw = drawPlace(text[0], text[1], text[2]);
  atlas.add(draw, x, y0, z, fx, fz, W, Hb);
  atlas.add(draw, x - fx * 0.14, y0, z - fz * 0.14, -fx, -fz, W, Hb);
  metal.box(W + 0.2, Hb + 0.2, 0.1, 0x4e5357, x - fx * 0.07, y0 + Hb / 2, z - fz * 0.07, -Math.atan2(rz, rx));
  for (const sd of [-1, 1]) metal.cyl(0.11, 0.13, y0 + Hb, 0x8f969b, x + rx * (W / 2 - 0.7) * sd, (y0 + Hb) / 2, z + rz * (W / 2 - 0.7) * sd, 8);
  world.addSolid({ kind: 'circle', x: x + rx * (W / 2 - 0.7), z: z + rz * (W / 2 - 0.7), r: 0.25, mat: 'metal' });
  world.addSolid({ kind: 'circle', x: x - rx * (W / 2 - 0.7), z: z - rz * (W / 2 - 0.7), r: 0.25, mat: 'metal' });
  const m = atlas.mesh(); if (m) group.add(m);
  const mm = metal.mesh(); mm.castShadow = true; group.add(mm);
  return group;
}

/** Central Park's giant national flag on its tall mast (a Connaught Place landmark), waving in the wind. */
export class GiantFlag {
  readonly group = new THREE.Group();
  private geo: THREE.PlaneGeometry;
  private base: Float32Array;
  constructor(world: World, readonly x: number, readonly z: number) {
    const H = 63, W = 24, Hf = 16;
    const b = new Builder();
    b.cyl(2.2, 2.6, 0.8, 0xd9d6cf, x, 0.4, z, 16);                 // plinth
    b.cyl(0.65, 0.42, H, 0xdfe3e6, x, H / 2, z, 14);                 // mast
    b.cyl(0.6, 0.6, 0.5, 0xc9a640, x, H + 0.25, z, 12);              // finial
    const mast = b.mesh(); mast.castShadow = true; this.group.add(mast);
    world.addSolid({ kind: 'circle', x, z, r: 2.6 });

    const cv = document.createElement('canvas'); cv.width = 768; cv.height = 512;
    const g = cv.getContext('2d')!;
    g.fillStyle = '#ff9933'; g.fillRect(0, 0, 768, 171);
    g.fillStyle = '#ffffff'; g.fillRect(0, 171, 768, 170);
    g.fillStyle = '#138808'; g.fillRect(0, 341, 768, 171);
    const cx = 384, cy = 256, r = 74;
    g.strokeStyle = '#000080'; g.fillStyle = '#000080'; g.lineWidth = 7;
    g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.arc(cx, cy, 12, 0, Math.PI * 2); g.fill();
    g.lineWidth = 3;
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a) * r, cy + Math.sin(a) * r); g.stroke();
    }
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 16;

    this.geo = new THREE.PlaneGeometry(W, Hf, 28, 12);
    this.geo.translate(W / 2, 0, 0);
    this.base = (this.geo.attributes.position.array as Float32Array).slice();
    const flag = new THREE.Mesh(this.geo, new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide, roughness: 0.85 }));
    flag.position.set(x + 0.5, H - Hf / 2 - 0.6, z);
    flag.castShadow = true;
    this.group.add(flag);
    this.update(0);
  }
  /** Wind ripple travelling from the mast to the free edge; the free edge moves most. */
  update(t: number, camX = this.x, camZ = this.z) {
    if (Math.hypot(camX - this.x, camZ - this.z) > 1800) return;
    const p = this.geo.attributes.position.array as Float32Array, b = this.base;
    for (let i = 0; i < p.length; i += 3) {
      const u = b[i] / 24, y = b[i + 1];
      const w = Math.sin(b[i] * 0.32 - t * 3.1 + y * 0.08) * 1.3 + Math.sin(b[i] * 0.7 - t * 4.7) * 0.35;
      p[i + 2] = w * Math.min(1, u * 1.6);
      p[i] = b[i] * (1 - 0.03 * u);                 // cloth shortens a little as it ripples
      p[i + 1] = y - u * u * 0.9;                    // and sags slightly at the fly end
    }
    this.geo.attributes.position.needsUpdate = true;
    this.geo.computeVertexNormals();
  }
}
