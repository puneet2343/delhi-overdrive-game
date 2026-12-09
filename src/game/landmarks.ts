import * as THREE from 'three';
import { triMat } from './materials';
import { Builder, P2 } from './util';
import type { Solid } from './world';

/** Our own low-poly landmark models, placed from public coordinates (metres from India Gate). */
export interface Zone { x: number; z: number; r: number; name: string }

// Central Vista axis (Kartavya Path), measured from the OSM road geometry.
export const AXIS_ANGLE = Math.atan2(47.7, 899);
export function axisPoint(x: number, off = 0): { x: number; z: number } {
  const z = -12 + Math.tan(AXIS_ANGLE) * (x + 180);
  return { x: x - off * Math.sin(AXIS_ANGLE), z: z + off * Math.cos(AXIS_ANGLE) };
}

const STONE = 0xdcc6a0, BUFF = 0xe6d6b4, RED = 0xb3644a, DARK = 0x8b7a60, CREAM = 0xefe4cc;

/** Rotated rectangle as a collision polygon. hx/hz are half sizes in local x/z. */
function rect(cx: number, cz: number, hx: number, hz: number, ry: number, lx = 0, lz = 0): Solid {
  const c = Math.cos(ry), s = Math.sin(ry);
  const pts: P2[] = [[-hx, -hz], [hx, -hz], [hx, hz], [-hx, hz]].map(([x, z]) => {
    const X = x + lx, Z = z + lz;
    // three.js rotation about y: x' = x cos + z sin, z' = -x sin + z cos
    return [cx + X * c + Z * s, cz - X * s + Z * c] as P2;
  });
  const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
  return { kind: 'poly', pts, minx: Math.min(...xs), maxx: Math.max(...xs), minz: Math.min(...zs), maxz: Math.max(...zs) };
}

let stoneMat: THREE.Material | null = null;
function place(b: Builder, x: number, z: number, ry: number, shadow = true): THREE.Mesh {
  stoneMat ??= triMat({ tex: 'buffstone', scale: 0.45, vertexColors: true, roughness: 0.92, boost: 2.6 });
  const m = b.mesh(stoneMat);
  m.position.set(x, 0, z);
  m.rotation.y = ry;
  m.castShadow = shadow;
  m.receiveShadow = true;
  return m;
}

function indiaGate(): Builder {
  const b = new Builder();
  b.box(30, 1.2, 46, STONE, 0, 0.6, 0);            // plinth
  b.box(26, 1.4, 40, RED, 0, 1.9, 0);
  for (const s of [-1, 1]) {
    b.box(12, 24, 10.5, STONE, 0, 2.6 + 12, s * 9.75);   // piers
    b.box(12.4, 1, 11, DARK, 0, 9, s * 9.75);              // string course
    b.box(4, 6, 0.4, DARK, 0, 8, s * 15.1);                // small side arch hints
    b.box(12, 2.2, 1.6, STONE, 0, 23.6, s * 3.7);          // arch curve
    b.box(12, 1.2, 1, STONE, 0, 22.4, s * 2.6);
  }
  b.box(12, 8, 9, STONE, 0, 30.6, 0);                       // over the opening
  b.box(12.6, 0.6, 9.6, DARK, 0, 26.9, 0);
  b.box(13.4, 1.2, 31.6, BUFF, 0, 35.2, 0);                 // cornice
  b.box(12.2, 0.6, 30, DARK, 0, 34.3, 0);
  b.box(10.5, 4.5, 25, STONE, 0, 38, 0);                    // attic
  b.box(8.5, 2.6, 18, BUFF, 0, 41.5, 0);
  b.cyl(4.5, 5.4, 1.6, STONE, 0, 43.6, 0, 12);              // shallow bowl
  b.cyl(5, 4.2, 0.8, DARK, 0, 44.6, 0, 12);
  return b;
}

function canopy(): Builder {
  const b = new Builder();
  b.box(18, 1.4, 18, RED, 0, 0.7, 0);
  b.box(15, 1, 15, STONE, 0, 1.9, 0);
  for (const [x, z] of [[-5.5, -5.5], [5.5, -5.5], [-5.5, 5.5], [5.5, 5.5]]) b.box(1.8, 11, 1.8, STONE, x, 7.9, z);
  b.box(15, 1.6, 15, STONE, 0, 14.2, 0);
  b.box(12, 1.6, 12, BUFF, 0, 15.8, 0);
  b.sphere(5.2, BUFF, 0, 16.6, 0, 12, 6, true, 0.9);
  b.cyl(0.25, 0.5, 3, DARK, 0, 22.6, 0, 6);
  // statue under the canopy (dark granite, standing figure)
  b.box(3, 2.2, 3, 0x3a3836, 0, 3.5, 0);
  b.box(1.6, 3.2, 1.1, 0x2c2b2a, 0, 6.2, 0);
  b.box(0.7, 2.4, 0.7, 0x2c2b2a, -0.4, 3.4 + 0.8, 0).box(0.7, 2.4, 0.7, 0x2c2b2a, 0.4, 4.2, 0);
  b.sphere(0.55, 0x2c2b2a, 0, 8.4, 0, 8, 6);
  return b;
}

function warMemorial(): Builder {
  const b = new Builder();
  b.cyl(62, 62, 0.25, 0xcfc7b8, 0, 0.12, 0, 40);
  b.cyl(46, 46, 0.35, 0x7ea05a, 0, 0.2, 0, 40);       // Raksha Chakra lawn ring
  b.cyl(34, 34, 0.45, 0xc9c0b0, 0, 0.25, 0, 36);
  b.cyl(20, 20, 0.55, 0xb8ad9a, 0, 0.3, 0, 32);
  for (let i = 0; i < 40; i++) {                        // walls of honour
    const a = (i / 40) * Math.PI * 2;
    b.box(5, 2.4, 0.6, 0x6e6a62, Math.cos(a) * 30, 1.4, Math.sin(a) * 30, -a + Math.PI / 2);
  }
  b.cyl(2.2, 2.6, 1.2, 0x9c9585, 0, 1.2, 0, 10);
  b.cyl(0.9, 1.5, 15, 0xd9d3c4, 0, 9.3, 0, 8);          // central obelisk
  b.cyl(1.4, 0.9, 0.8, 0x8f6b3a, 0, 17.2, 0, 8);
  b.add(new THREE.ConeGeometry(0.7, 2, 6), 0xff8a1c, 0, 18.4, 0);  // eternal flame
  return b;
}

function secretariat(mirror: number): Builder {
  // North Block (mirror=-1, north of the axis) and South Block (mirror=+1).
  const b = new Builder();
  const inner = -mirror; // direction towards the axis in local z
  b.box(260, 7, 46, RED, 0, 3.5, 0);
  b.box(260, 13, 42, BUFF, 0, 13.5, 0);
  b.box(262, 1, 48, STONE, 0, 20.4, 0);
  for (const x of [-110, 110]) {               // wings reaching towards the axis
    b.box(34, 7, 36, RED, x, 3.5, inner * 38);
    b.box(32, 13, 34, BUFF, x, 13.5, inner * 38);
    b.box(34, 1, 36, STONE, x, 20.4, inner * 38);
  }
  for (let x = -120; x <= 120; x += 8) b.box(1.2, 12, 0.6, STONE, x, 13.5, inner * 21.3); // pilasters
  b.box(34, 10, 34, BUFF, 0, 25, 0);              // central tower
  b.cyl(9.5, 10, 6, STONE, 0, 33, 0, 16);
  b.sphere(9.5, CREAM, 0, 36, 0, 16, 8, true, 0.95);
  b.cyl(0.4, 0.8, 4, DARK, 0, 47, 0, 6);
  for (const x of [-40, 40]) { b.box(8, 6, 8, STONE, x, 23.5, 0); b.sphere(3, CREAM, x, 26.5, 0, 10, 5, true); }
  return b;
}

function rashtrapatiBhavan(): Builder {
  const b = new Builder();
  b.box(120, 8, 196, RED, 0, 4, 0);
  b.box(112, 14, 190, BUFF, 0, 15, 0);
  b.box(116, 1.2, 194, STONE, 0, 22.6, 0);
  for (const s of [-1, 1]) {                    // side wings
    b.box(80, 7, 40, RED, -20, 3.5, s * 115);
    b.box(76, 11, 38, BUFF, -20, 12.5, s * 115);
    b.box(78, 1, 40, STONE, -20, 18.5, s * 115);
  }
  // east portico with 12 columns
  b.box(18, 3, 80, STONE, 66, 1.5, 0);
  for (let i = 0; i < 12; i++) b.cyl(1, 1.15, 16, CREAM, 70, 11, -33 + i * 6, 8);
  b.box(14, 2.4, 76, STONE, 70, 20.2, 0);
  b.box(14, 1.4, 70, BUFF, 70, 22.1, 0);
  for (let i = 0; i < 5; i++) b.box(6, 0.6, 84 - i * 2, STONE, 80 + i * 1.4, 0.3 + i * 0.6, 0); // steps
  // the dome
  b.cyl(20, 21, 6, STONE, 0, 26, 0, 20);
  b.cyl(16.5, 16.5, 8, BUFF, 0, 33, 0, 20);
  b.cyl(17.2, 17.2, 1, STONE, 0, 37.4, 0, 20);
  b.sphere(16, 0xa88763, 0, 37.8, 0, 20, 10, true, 0.95);
  b.cyl(1.2, 2, 3, STONE, 0, 53.6, 0, 8);
  b.cyl(0.15, 0.15, 10, 0xdddddd, 0, 60, 0, 5);      // flag pole + national flag
  b.box(0.1, 1.2, 5.4, 0xff9933, 0, 63.6, 2.7).box(0.1, 1.2, 5.4, 0xffffff, 0, 62.4, 2.7).box(0.1, 1.2, 5.4, 0x138808, 0, 61.2, 2.7);
  // chhatris on the roof corners
  for (const [x, z] of [[-45, -80], [-45, 80], [45, -80], [45, 80]]) {
    b.box(6, 4, 6, STONE, x, 25, z);
    b.sphere(3.2, CREAM, x, 27, z, 10, 5, true);
  }
  // forecourt
  b.box(150, 0.25, 140, 0xcbb491, 150, 0.12, 0);
  return b;
}

function jaipurColumn(): Builder {
  const b = new Builder();
  b.box(6, 2.4, 6, RED, 0, 1.2, 0);
  b.box(4.4, 3, 4.4, STONE, 0, 3.9, 0);
  b.cyl(0.9, 1.3, 30, CREAM, 0, 20.4, 0, 10);
  b.cyl(1.8, 1, 1.6, STONE, 0, 36.2, 0, 10);
  b.sphere(1.2, 0xc9a85c, 0, 37.6, 0, 8, 6);
  b.add(new THREE.OctahedronGeometry(1.4, 0), 0xe0c36a, 0, 40, 0, 0, 0, 0, 0.3, 1.2, 1);
  return b;
}

function oldParliament(): Builder {
  const b = new Builder();
  b.cyl(90, 91, 4, RED, 0, 2, 0, 48);
  b.cyl(80, 80, 18, BUFF, 0, 13, 0, 48);
  const n = 72;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    b.cyl(0.9, 1, 14, CREAM, Math.cos(a) * 86.5, 11, Math.sin(a) * 86.5, 6);
  }
  b.cyl(89, 89, 2.4, STONE, 0, 19.2, 0, 48);
  b.cyl(30, 34, 5, BUFF, 0, 22, 0, 24);
  b.sphere(26, 0xc9b591, 0, 24, 0, 20, 6, true, 0.3);
  return b;
}

function newParliament(): Builder {
  const b = new Builder();
  b.add(new THREE.CylinderGeometry(66, 68, 6, 3), RED, 0, 3, 0);
  b.add(new THREE.CylinderGeometry(63, 63, 14, 3), BUFF, 0, 13, 0);
  b.add(new THREE.CylinderGeometry(65, 65, 1.4, 3), STONE, 0, 20.6, 0);
  b.cyl(14, 16, 6, STONE, 0, 24, 0, 16);
  b.sphere(13, CREAM, 0, 26.5, 0, 16, 6, true, 0.45);
  for (let i = 0; i < 3; i++) {                     // three entrance porticos
    const a = (i / 3) * Math.PI * 2 + Math.PI / 3;
    b.box(10, 16, 24, STONE, Math.sin(a) * 34, 8, Math.cos(a) * 34, a);
  }
  return b;
}

export function buildLandmarks() {
  const group = new THREE.Group();
  const solids: Solid[] = [];
  const zones: Zone[] = [];
  const ry = -AXIS_ANGLE;

  const ig = axisPoint(0);
  group.add(place(indiaGate(), ig.x, ig.z, ry));
  solids.push(rect(ig.x, ig.z, 6.2, 5.4, ry, 0, -9.75), rect(ig.x, ig.z, 6.2, 5.4, ry, 0, 9.75));
  zones.push({ x: ig.x, z: ig.z, r: 40, name: 'India Gate' });

  const cp = axisPoint(150);
  group.add(place(canopy(), cp.x, cp.z, ry));
  solids.push(rect(cp.x, cp.z, 9, 9, ry));
  zones.push({ x: cp.x, z: cp.z, r: 16, name: 'India Gate Canopy' });

  group.add(place(warMemorial(), 351, 34, 0, false));
  solids.push({ kind: 'circle', x: 351, z: 34, r: 3 });
  zones.push({ x: 351, z: 34, r: 64, name: 'National War Memorial' });

  for (const [mirror, name] of [[-1, 'North Block'], [1, 'South Block']] as const) {
    const p = axisPoint(-2280, mirror * 100);
    group.add(place(secretariat(mirror), p.x, p.z, ry));
    solids.push(rect(p.x, p.z, 130, 23, ry));
    for (const x of [-110, 110]) solids.push(rect(p.x, p.z, 17, 18, ry, x, -mirror * 38));
    zones.push({ x: p.x, z: p.z, r: 140, name });
  }

  const rb = axisPoint(-2941);
  group.add(place(rashtrapatiBhavan(), rb.x, rb.z, ry));
  solids.push(rect(rb.x, rb.z, 60, 98, ry), rect(rb.x, rb.z, 40, 20, ry, -20, -115), rect(rb.x, rb.z, 40, 20, ry, -20, 115),
    rect(rb.x, rb.z, 8, 42, ry, 70, 0));
  zones.push({ x: rb.x, z: rb.z, r: 125, name: 'Rashtrapati Bhavan' });

  const jc = axisPoint(-2711);
  group.add(place(jaipurColumn(), jc.x, jc.z, ry));
  solids.push(rect(jc.x, jc.z, 3, 3, ry));
  zones.push({ x: jc.x, z: jc.z, r: 10, name: 'Jaipur Column' }, { x: -2711, z: -152, r: 8, name: 'Jaipur Column' });

  group.add(place(oldParliament(), -2092, -507, 0));
  solids.push({ kind: 'circle', x: -2092, z: -507, r: 90 });
  zones.push({ x: -2092, z: -507, r: 95, name: 'Samvidhan Sadan' });

  group.add(place(newParliament(), -1960, -420, 0));
  const tri: P2[] = [0, 1, 2].map((i) => {
    const a = (i / 3) * Math.PI * 2;
    return [-1960 + Math.sin(a) * 66, -420 + Math.cos(a) * 66] as P2;
  });
  const xs = tri.map((p) => p[0]), zs = tri.map((p) => p[1]);
  solids.push({ kind: 'poly', pts: tri, minx: Math.min(...xs), maxx: Math.max(...xs), minz: Math.min(...zs), maxz: Math.max(...zs) });
  zones.push({ x: -1960, z: -420, r: 70, name: 'Sansad Bhavan' });

  return { group, solids, zones };
}
