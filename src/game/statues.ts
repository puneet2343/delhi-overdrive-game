/** Our own low-poly sculptures: the six guardian creatures of the new Parliament gates, the Lion Capital
 *  emblem and a seated statue. Each faces +x with its base at y = 0 (local metres). */
import * as THREE from 'three';
import { Builder } from './util';

export type Guardian = 'gaja' | 'ashwa' | 'garuda' | 'makar' | 'hamsa' | 'shardula';

const ell = (b: Builder, rx: number, ry: number, rz: number, c: number, x: number, y: number, z: number, ws = 10, hs = 7) =>
  b.add(new THREE.SphereGeometry(1, ws, hs), c, x, y, z, 0, 0, 0, rx, ry, rz);
const limb = (b: Builder, r: number, h: number, c: number, x: number, y: number, z: number, rx = 0, rz = 0) =>
  b.cyl(r * 0.85, r, h, c, x, y, z, 7, rx, rz);
/** Tube along a curve (trunk, neck, tail). */
function tube(b: Builder, pts: THREE.Vector3[], r0: number, r1: number, c: number) {
  const curve = new THREE.CatmullRomCurve3(pts);
  const g = new THREE.TubeGeometry(curve, 14, 1, 7, false);
  // taper: scale each ring between r0 and r1
  const pos = g.attributes.position as THREE.BufferAttribute, rings = 15, per = 8;
  const p = new THREE.Vector3(), ctr = new THREE.Vector3();
  for (let i = 0; i < rings; i++) {
    const t = i / (rings - 1), r = r0 + (r1 - r0) * t;
    curve.getPointAt(t, ctr);
    for (let j = 0; j < per; j++) {
      const k = i * per + j;
      if (k >= pos.count) break;
      p.fromBufferAttribute(pos, k).sub(ctr).multiplyScalar(r).add(ctr);
      pos.setXYZ(k, p.x, p.y, p.z);
    }
  }
  g.computeVertexNormals();
  b.add(g, c);
}

/** Guardian creature on its own red plinth, about 3.4 m tall overall. */
export function guardian(kind: Guardian, stone = 0x4a4540, plinth = 0xa85a42): Builder {
  const b = new Builder();
  const C = stone;
  b.box(3.6, 1.2, 1.9, plinth, 0, 0.6, 0);
  b.box(3.8, 0.18, 2.1, 0xc9a47c, 0, 1.29, 0);
  const y0 = 1.38;
  switch (kind) {
    case 'gaja': {   // elephant, trunk raised in salute
      ell(b, 1.35, 0.95, 0.8, C, -0.1, y0 + 1.75, 0);
      for (const [x, z] of [[-0.8, -0.45], [-0.8, 0.45], [0.65, -0.45], [0.65, 0.45]]) limb(b, 0.3, 1.2, C, x, y0 + 0.6, z);
      ell(b, 0.62, 0.62, 0.58, C, 1.25, y0 + 2.25, 0);
      for (const s of [-1, 1]) ell(b, 0.12, 0.55, 0.5, C, 1.05, y0 + 2.3, s * 0.62);       // ears
      tube(b, [new THREE.Vector3(1.7, y0 + 2.0, 0), new THREE.Vector3(2.05, y0 + 1.4, 0), new THREE.Vector3(2.25, y0 + 1.9, 0), new THREE.Vector3(2.0, y0 + 2.7, 0)], 0.2, 0.09, C);
      for (const s of [-1, 1]) b.add(new THREE.ConeGeometry(0.07, 0.7, 6), 0xe8e0cc, 1.85, y0 + 1.75, s * 0.25, 0, 0, Math.PI / 2 + 0.5);
      b.box(1.6, 0.12, 1.5, 0x8a2f25, -0.1, y0 + 2.7, 0);                                    // saddle cloth
      tube(b, [new THREE.Vector3(-1.4, y0 + 1.9, 0), new THREE.Vector3(-1.6, y0 + 1.2, 0)], 0.06, 0.04, C);
      break;
    }
    case 'ashwa': {  // horse rearing slightly
      ell(b, 1.1, 0.55, 0.45, C, 0, y0 + 1.75, 0, 10, 7);
      for (const [x, z] of [[-0.75, -0.22], [-0.75, 0.22]]) limb(b, 0.13, 1.3, C, x, y0 + 0.65, z);
      limb(b, 0.13, 1.15, C, 0.75, y0 + 1.25, -0.22, 0, 0.6);
      limb(b, 0.13, 1.3, C, 0.78, y0 + 0.65, 0.22);
      tube(b, [new THREE.Vector3(0.8, y0 + 1.9, 0), new THREE.Vector3(1.15, y0 + 2.6, 0), new THREE.Vector3(1.35, y0 + 3.0, 0)], 0.32, 0.22, C);
      ell(b, 0.45, 0.2, 0.18, C, 1.6, y0 + 2.95, 0);                                         // head
      b.box(0.5, 0.5, 0.06, 0x3a3532, 1.1, y0 + 2.75, 0);                                     // mane
      tube(b, [new THREE.Vector3(-1.05, y0 + 1.85, 0), new THREE.Vector3(-1.4, y0 + 1.4, 0), new THREE.Vector3(-1.45, y0 + 0.9, 0)], 0.12, 0.05, C);
      break;
    }
    case 'garuda': { // eagle-man with wings spread
      ell(b, 0.45, 0.85, 0.4, C, 0, y0 + 1.6, 0);
      limb(b, 0.14, 1.0, C, 0, y0 + 0.5, -0.2); limb(b, 0.14, 1.0, C, 0, y0 + 0.5, 0.2);
      ell(b, 0.32, 0.34, 0.3, C, 0.05, y0 + 2.7, 0);
      b.add(new THREE.ConeGeometry(0.11, 0.45, 6), 0xc49a4a, 0.42, y0 + 2.65, 0, 0, 0, -Math.PI / 2 - 0.3);
      for (const s of [-1, 1]) {
        b.add(new THREE.BoxGeometry(0.35, 1.3, 1.9), C, -0.1, y0 + 2.3, s * 1.15, s * 0.35, 0, 0);
        b.add(new THREE.BoxGeometry(0.3, 0.9, 1.2), C, -0.15, y0 + 2.9, s * 2.0, s * 0.8, 0, 0);
      }
      b.add(new THREE.ConeGeometry(0.22, 0.5, 6), 0xc49a4a, 0.05, y0 + 3.1, 0);           // crown
      break;
    }
    case 'makar': {  // sea creature: crocodile body, elephant-like trunk, curled tail
      ell(b, 1.5, 0.5, 0.55, C, -0.2, y0 + 0.75, 0);
      for (const [x, z] of [[-0.9, -0.45], [-0.9, 0.45], [0.6, -0.45], [0.6, 0.45]]) limb(b, 0.14, 0.5, C, x, y0 + 0.25, z, z * 0.6);
      ell(b, 0.7, 0.4, 0.4, C, 1.45, y0 + 1.0, 0);
      tube(b, [new THREE.Vector3(2.0, y0 + 1.0, 0), new THREE.Vector3(2.4, y0 + 1.5, 0), new THREE.Vector3(2.3, y0 + 2.1, 0)], 0.17, 0.07, C);
      tube(b, [new THREE.Vector3(-1.6, y0 + 0.8, 0), new THREE.Vector3(-2.0, y0 + 1.5, 0), new THREE.Vector3(-1.7, y0 + 2.4, 0), new THREE.Vector3(-1.2, y0 + 2.6, 0)], 0.3, 0.08, C);
      for (let i = 0; i < 5; i++) b.add(new THREE.ConeGeometry(0.12, 0.3, 5), C, -0.9 + i * 0.4, y0 + 1.3, 0);   // ridge
      break;
    }
    case 'hamsa': {  // swan, wings folded, long curved neck
      ell(b, 1.0, 0.6, 0.6, C, -0.2, y0 + 0.95, 0);
      b.add(new THREE.ConeGeometry(0.4, 0.9, 6), C, -1.15, y0 + 1.25, 0, 0, 0, Math.PI / 2 + 0.6);   // tail
      for (const s of [-1, 1]) ell(b, 0.85, 0.32, 0.12, C, -0.3, y0 + 1.25, s * 0.55);
      tube(b, [new THREE.Vector3(0.6, y0 + 1.2, 0), new THREE.Vector3(1.0, y0 + 2.0, 0), new THREE.Vector3(0.75, y0 + 2.7, 0), new THREE.Vector3(1.05, y0 + 3.0, 0)], 0.2, 0.12, C);
      ell(b, 0.28, 0.2, 0.18, C, 1.2, y0 + 3.0, 0);
      b.add(new THREE.ConeGeometry(0.07, 0.35, 6), 0xc49a4a, 1.5, y0 + 2.97, 0, 0, 0, -Math.PI / 2);
      break;
    }
    case 'shardula': { // seated lion-bodied guardian, head raised
      ell(b, 0.9, 0.7, 0.55, C, -0.4, y0 + 1.0, 0);
      ell(b, 0.55, 0.95, 0.5, C, 0.25, y0 + 1.6, 0);
      for (const z of [-0.3, 0.3]) limb(b, 0.15, 1.3, C, 0.55, y0 + 0.65, z);
      for (const z of [-0.45, 0.45]) ell(b, 0.55, 0.4, 0.18, C, -0.6, y0 + 0.45, z);
      ell(b, 0.6, 0.6, 0.58, 0x3d3833, 0.55, y0 + 2.55, 0);                                  // mane
      ell(b, 0.38, 0.36, 0.34, C, 0.95, y0 + 2.5, 0);                                        // face
      for (const s of [-1, 1]) b.add(new THREE.ConeGeometry(0.08, 0.4, 5), C, 0.6, y0 + 3.1, s * 0.25);   // ears / horns
      tube(b, [new THREE.Vector3(-1.2, y0 + 0.6, 0), new THREE.Vector3(-1.5, y0 + 1.3, 0.3), new THREE.Vector3(-1.2, y0 + 1.9, 0.4)], 0.1, 0.05, C);
      break;
    }
  }
  return b;
}

/** The Lion Capital: four lions back to back on a round abacus with wheels, on a bell. Height ~6.5 m. */
export function lionCapital(bronze = 0x6a4a28): Builder {
  const b = new Builder();
  const C = bronze;
  b.cyl(1.9, 2.3, 1.6, C, 0, 0.8, 0, 20);                     // inverted lotus bell
  b.cyl(2.25, 2.25, 0.25, C, 0, 1.7, 0, 20);
  b.cyl(2.1, 2.1, 1.0, C, 0, 2.3, 0, 24);                     // abacus
  for (let i = 0; i < 4; i++) {                               // dharma wheels on the abacus
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    b.add(new THREE.TorusGeometry(0.36, 0.07, 6, 16), 0x8a6a38, Math.cos(a) * 2.12, 2.3, Math.sin(a) * 2.12, 0, -a + Math.PI / 2, 0);
  }
  for (let i = 0; i < 4; i++) {                               // lions, each facing outwards
    const a = (i / 4) * Math.PI * 2;
    const cx = Math.cos(a), sz = Math.sin(a);
    const at = (r: number) => [cx * r, sz * r] as const;
    const [bx, bz] = at(0.75);
    b.add(new THREE.SphereGeometry(1, 10, 7), C, bx, 3.75, bz, 0, -a, 0, 0.75, 1.05, 0.6);   // chest
    const [hx, hz] = at(1.15);
    b.add(new THREE.SphereGeometry(1, 10, 8), C, hx, 4.95, hz, 0, -a, 0, 0.7, 0.8, 0.75);   // mane
    const [fx, fz] = at(1.55);
    b.add(new THREE.SphereGeometry(1, 8, 6), C, fx, 4.85, fz, 0, -a, 0, 0.45, 0.42, 0.42);  // face/jaw
    for (const s of [-1, 1]) {
      const px = cx * 1.25 - sz * 0.32 * s, pz = sz * 1.25 + cx * 0.32 * s;
      b.cyl(0.14, 0.17, 1.4, C, px, 3.4, pz, 7);                                             // front legs
    }
  }
  b.cyl(0.9, 1.2, 1.3, C, 0, 5.2, 0, 12);                      // backs merging in the middle
  return b;
}

/** Seated figure in meditation on a stone pedestal (bronze), total height ~ h. */
export function seatedStatue(h = 4.9, bronze = 0x5a3f22): Builder {
  const b = new Builder();
  b.box(4.2, 1.6, 4.2, 0x9b8f80, 0, 0.8, 0);
  b.box(3.6, 0.3, 3.6, 0xb5aa98, 0, 1.75, 0);
  const s = (h - 1.9) / 3.0, y = 1.9;
  b.add(new THREE.SphereGeometry(1, 10, 6), bronze, 0, y + 0.35 * s, 0, 0, 0, 0, 1.25 * s, 0.4 * s, 1.0 * s);   // crossed legs
  b.add(new THREE.SphereGeometry(1, 10, 8), bronze, 0, y + 1.3 * s, 0, 0, 0, 0, 0.65 * s, 0.95 * s, 0.5 * s);    // body + shawl
  b.add(new THREE.SphereGeometry(1, 10, 8), bronze, 0.05 * s, y + 2.55 * s, 0, 0, 0, 0, 0.36 * s, 0.42 * s, 0.36 * s);   // head
  for (const z of [-0.5, 0.5]) b.add(new THREE.SphereGeometry(1, 8, 6), bronze, 0.45 * s, y + 0.75 * s, z * s, 0, 0, 0, 0.45 * s, 0.18 * s, 0.2 * s);   // hands on knees
  return b;
}
