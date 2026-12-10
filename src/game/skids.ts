import * as THREE from 'three';

/**
 * Tyre marks: dark rubber streaks on the road when a tyre slides, spins or locks, and torn-up ruts on grass.
 * One mesh holds every mark (a ring of strip pieces; the oldest are reused), so it costs one draw call.
 */
const MAX = 3000;          // strip pieces kept in the world
const STEP = 0.3;          // a new piece every 30 cm of travel

interface Trail { lx: number; lz: number; rx: number; rz: number; y: number; x: number; z: number; a: number; t: number }

export class SkidMarks {
  mesh: THREE.Mesh;
  private pos = new Float32Array(MAX * 4 * 3);
  private col = new Float32Array(MAX * 4 * 4);
  private next = 0; private used = 0;
  private trails = new Map<string, Trail>();
  private dirty = false;
  private clock = 0;

  constructor(scene: THREE.Scene) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    const idx = new Uint32Array(MAX * 6);
    for (let i = 0; i < MAX; i++) { const v = i * 4; idx.set([v, v + 1, v + 2, v + 1, v + 3, v + 2], i * 6); }
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.setDrawRange(0, 0);
    const m = new THREE.MeshBasicMaterial({
      vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
    });
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.name = 'skidmarks';
    scene.add(this.mesh);
  }

  /**
   * A tyre at (x, y, z) heading along (dx, dz), width w, marking with strength a (0..1).
   * key names the tyre so its streak joins up from frame to frame.
   */
  mark(key: string, x: number, y: number, z: number, dx: number, dz: number, w: number, a: number, grass: boolean) {
    const t = this.trails.get(key);
    const nx = -dz * w * 0.5, nz = dx * w * 0.5;
    const L = { lx: x + nx, lz: z + nz, rx: x - nx, rz: z - nz };
    if (!t || this.clock - t.t > 0.25 || Math.hypot(x - t.x, z - t.z) > 3 || Math.abs(y - t.y) > 0.5) {   // a fresh streak
      this.trails.set(key, { ...L, x, z, y, a, t: this.clock });
      return;
    }
    t.t = this.clock;
    if (Math.hypot(x - t.x, z - t.z) < STEP) return;
    const i = this.next, v = i * 4, Y = y + 0.025;
    this.pos.set([t.lx, t.y + 0.025, t.lz, t.rx, t.y + 0.025, t.rz, L.lx, Y, L.lz, L.rx, Y, L.rz], v * 3);
    // rubber is near-black; grass ruts are dark earth
    const [r, g, b] = grass ? [0.2, 0.15, 0.08] : [0.04, 0.04, 0.04];
    const a0 = Math.min(0.7, t.a * 0.7), a1 = Math.min(0.7, a * 0.7);
    this.col.set([r, g, b, a0, r, g, b, a0, r, g, b, a1, r, g, b, a1], v * 4);
    Object.assign(t, L, { x, z, y, a });
    this.next = (this.next + 1) % MAX;
    this.used = Math.min(MAX, this.used + 1);
    this.dirty = true;
  }

  /** End a tyre's streak (it stopped sliding). */
  lift(key: string) { this.trails.delete(key); }

  update(dt: number) {
    this.clock += dt;
    if (!this.dirty) return;
    this.dirty = false;
    const g = this.mesh.geometry;
    g.setDrawRange(0, this.used * 6);
    g.attributes.position.needsUpdate = true;
    g.attributes.color.needsUpdate = true;
  }
}
