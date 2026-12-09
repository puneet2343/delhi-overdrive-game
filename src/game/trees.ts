import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

/** One avenue / park tree placed by the world (cheap stylised instance + where it is). */
export interface TreeRef { x: number; z: number; s: number; sy: number; rot: number; trunks: THREE.InstancedMesh; crowns: THREE.InstancedMesh; i: number; m: THREE.Matrix4; solid?: object }

/** Realistic tree model (CC-BY acacia), normalised: trunk base at the origin, 1 unit tall. */
let parts: { geo: THREE.BufferGeometry; mat: THREE.Material }[] = [];
export async function loadTree(base: string) {
  try {
    const g = await new GLTFLoader().loadAsync(`${base}/assets/models/acacia.glb`);
    g.scene.updateMatrixWorld(true);
    const list: { geo: THREE.BufferGeometry; mat: THREE.Material }[] = [];
    g.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const geo = m.geometry.clone().applyMatrix4(m.matrixWorld);
      const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.MeshStandardMaterial;
      if (/leaf/i.test(mat.name)) {   // cut-out leaves: alpha test (no sorting), both sides, a little sheen
        mat.transparent = false; mat.alphaTest = 0.12; mat.side = THREE.DoubleSide; mat.depthWrite = true;
        mat.roughness = 0.8; mat.metalness = 0; mat.color.setRGB(0.48, 0.82, 0.38);   // fuller, greener canopy (Delhi summer)
      } else { mat.roughness = 0.95; }
      list.push({ geo, mat });
    });
    const bb = new THREE.Box3();
    for (const p of list) { p.geo.computeBoundingBox(); bb.union(p.geo.boundingBox!); }
    // trunk base: centre of the bark part's lowest slice
    const bark = list.find((p) => !/leaf/i.test(p.mat.name)) ?? list[0];
    const pos = bark.geo.attributes.position;
    let cx = 0, cz = 0, n = 0;
    for (let i = 0; i < pos.count; i++) if (pos.getY(i) < bb.min.y + 0.6) { cx += pos.getX(i); cz += pos.getZ(i); n++; }
    if (n) { cx /= n; cz /= n; }
    const h = bb.max.y - bb.min.y;
    for (const p of list) { p.geo.translate(-cx, -bb.min.y, -cz); p.geo.scale(1 / h, 1 / h, 1 / h); p.geo.computeBoundingSphere(); }
    parts = list;
  } catch (e) { console.warn('tree model failed', e); }
}

/** The trees close to the camera are swapped for the realistic model; far ones stay cheap. */
export class NearTrees {
  group = new THREE.Group();
  private meshes: THREE.InstancedMesh[] = [];
  private shown: TreeRef[] = [];
  private lastX = 1e9; private lastZ = 1e9; private timer = 0;
  private zero = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(private grid: Map<string, TreeRef[]>, private cell: number, private cap: number) {
    for (const p of parts) {
      const im = new THREE.InstancedMesh(p.geo, p.mat, cap);
      im.count = 0; im.castShadow = true; im.frustumCulled = false;
      this.meshes.push(im); this.group.add(im);
    }
  }

  update(dt: number, cx: number, cz: number) {
    if (!this.meshes.length) return;
    this.timer -= dt;
    if (this.timer > 0 && Math.hypot(cx - this.lastX, cz - this.lastZ) < 12) return;
    this.timer = 0.5; this.lastX = cx; this.lastZ = cz;
    const R = 170, c0 = Math.floor((cx - R) / this.cell), c1 = Math.floor((cx + R) / this.cell);
    const r0 = Math.floor((cz - R) / this.cell), r1 = Math.floor((cz + R) / this.cell);
    const cand: { t: TreeRef; d: number }[] = [];
    for (let i = c0; i <= c1; i++) for (let j = r0; j <= r1; j++) {
      const l = this.grid.get(`${i},${j}`); if (!l) continue;
      for (const t of l) { const d = (t.x - cx) ** 2 + (t.z - cz) ** 2; if (d < R * R) cand.push({ t, d }); }
    }
    cand.sort((a, b) => a.d - b.d);
    const next = cand.slice(0, this.cap).map((c) => c.t);
    const keep = new Set(next);
    const dirty = new Set<THREE.InstancedMesh>();
    for (const t of this.shown) if (!keep.has(t)) { t.trunks.setMatrixAt(t.i, t.m); t.crowns.setMatrixAt(t.i, t.m); dirty.add(t.trunks); dirty.add(t.crowns); }
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
    next.forEach((t, k) => {
      t.trunks.setMatrixAt(t.i, this.zero); t.crowns.setMatrixAt(t.i, this.zero); dirty.add(t.trunks); dirty.add(t.crowns);
      const H = 8.5 * t.s * t.sy;
      m.compose(p.set(t.x, 0, t.z), q.setFromAxisAngle(up, t.rot), s.set(H * 0.95, H, H * 0.95));
      for (const im of this.meshes) im.setMatrixAt(k, m);
    });
    for (const im of this.meshes) { im.count = next.length; im.instanceMatrix.needsUpdate = true; }
    for (const d of dirty) d.instanceMatrix.needsUpdate = true;
    this.shown = next;
  }
}
