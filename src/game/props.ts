import * as THREE from 'three';
import { Builder, Grid, cumulative, sampleAt, clamp } from './util';
import type { World } from './world';

/** Breakable street furniture: Delhi-style lamp posts along the main roads. They block you when you
    bump them slowly and snap off and fall over (with a bounce) when you hit them at speed. */
interface Post { x: number; z: number; ang: number; i: number; mesh: THREE.InstancedMesh; broken: boolean }
interface Falling { pivot: THREE.Group; tilt: THREE.Group; th: number; om: number; vx: number; vz: number; t: number; rest: boolean }

const H = 8.6;

function lampGeometry() {
  const b = new Builder();
  b.box(0.42, 0.55, 0.42, 0x6b6f72, 0, 0.27, 0);                  // concrete plinth
  b.cyl(0.075, 0.13, H, 0x9aa2a8, 0, H / 2 + 0.3, 0, 8);           // tapered galvanised pole
  b.box(1.9, 0.08, 0.08, 0x9aa2a8, 0.9, H + 0.25, 0, 0, 0, 0.12);  // arm over the road
  b.box(0.7, 0.14, 0.3, 0x2f3336, 1.85, H + 0.33, 0);              // lamp head
  b.box(0.6, 0.03, 0.22, 0xf3f0e0, 1.85, H + 0.25, 0);             // lens
  return b.geometry();
}

export class StreetProps {
  readonly group = new THREE.Group();
  private grid = new Grid<Post>(30);
  private falling: Falling[] = [];
  private geo = lampGeometry();
  private mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.55 });
  private tmp: Post[] = [];
  private zero = new THREE.Matrix4().makeScale(0, 0, 0);
  count = 0;

  constructor(private world: World, startX: number, startZ: number, maxPosts = 2600) {
    // candidate spots along wide roads, both kerbs, every ~38 m; nearest to the start first
    const spots: { x: number; z: number; ang: number; d: number }[] = [];
    for (const r of world.map.roads) {
      if (r.b || r.w < 9.5 || !['primary', 'secondary', 'trunk', 'tertiary', 'primary_link', 'secondary_link'].includes(r.k)) continue;
      const cum = cumulative(r.p), L = cum[cum.length - 1];
      for (let s = 12; s < L - 8; s += 38) {
        const sm = sampleAt(r.p, cum, s);
        for (const sd of [1, -1]) {
          if (r.o && sd === -1 && (Math.floor(s / 38) % 2)) continue;   // one-way roads: thinner
          const off = r.w / 2 + 0.9;
          const nx = sm.dz * sd, nz = -sm.dx * sd;          // outward normal (towards the kerb)
          spots.push({ x: sm.x + nx * off, z: sm.z + nz * off, ang: Math.atan2(-nz, -nx), d: Math.hypot(sm.x - startX, sm.z - startZ) });
        }
      }
    }
    spots.sort((a, b) => a.d - b.d);
    const tiles = new Map<string, { x: number; z: number; ang: number }[]>();
    const taken = new Grid<{ x: number; z: number }>(20);
    for (const s of spots) {
      if (this.count >= maxPosts) break;
      if (world.solidAt(s.x, s.z, 0.6) || world.onRoad(s.x, s.z, 0.3)) continue;
      if (Math.hypot(s.x - startX, s.z - startZ) < 9) continue;   // keep the opening shot clear
      if (taken.query(s.x, s.z, 12).some((o) => Math.hypot(o.x - s.x, o.z - s.z) < 12)) continue;
      taken.insertBox(s, s.x, s.z, s.x, s.z);
      const k = `${Math.floor(s.x / 400)},${Math.floor(s.z / 400)}`;
      let t = tiles.get(k); if (!t) tiles.set(k, t = []); t.push(s);
      this.count++;
    }
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1);
    for (const list of tiles.values()) {
      const mesh = new THREE.InstancedMesh(this.geo, this.mat, list.length);
      let cx = 0, cz = 0;
      list.forEach((s, i) => {
        q.setFromAxisAngle(up, -s.ang);
        mesh.setMatrixAt(i, m4.compose(new THREE.Vector3(s.x, 0, s.z), q, one));
        const post: Post = { x: s.x, z: s.z, ang: s.ang, i, mesh, broken: false };
        this.grid.insertBox(post, s.x, s.z, s.x, s.z);
        cx += s.x; cz += s.z;
      });
      mesh.castShadow = true; mesh.receiveShadow = false;
      mesh.computeBoundingSphere();
      this.group.add(mesh);
      world.addCulled(mesh, cx / list.length, cz / list.length, 750);
    }
  }

  /** Push a walking person (or a slow vehicle circle) out of intact posts. */
  pushOut(p: { x: number; z: number }, r: number): boolean {
    let hit = false;
    for (const post of this.grid.query(p.x, p.z, r + 0.3, this.tmp)) {
      if (post.broken) continue;
      const dx = p.x - post.x, dz = p.z - post.z, d = Math.hypot(dx, dz), min = r + 0.2;
      if (d < min && d > 1e-4) { p.x = post.x + (dx / d) * min; p.z = post.z + (dz / d) * min; hit = true; }
    }
    return hit;
  }

  /** Vehicle body circle vs posts. Fast: the post snaps and falls the way the car was going. */
  hitByVehicle(cx: number, cz: number, r: number, vx: number, vz: number, onBreak: (x: number, z: number, speed: number) => void): { blocked: boolean; nx: number; nz: number } {
    const res = { blocked: false, nx: 0, nz: 0 };
    for (const post of this.grid.query(cx, cz, r + 0.3, this.tmp)) {
      if (post.broken) continue;
      const dx = cx - post.x, dz = cz - post.z, d = Math.hypot(dx, dz);
      if (d > r + 0.2 || d < 1e-4) continue;
      const sp = Math.hypot(vx, vz);
      if (sp > 4.5) { this.breakPost(post, vx, vz); onBreak(post.x, post.z, sp); }
      else { res.blocked = true; res.nx = dx / d; res.nz = dz / d; }
    }
    return res;
  }

  private breakPost(post: Post, vx: number, vz: number) {
    post.broken = true;
    post.mesh.setMatrixAt(post.i, this.zero);
    post.mesh.instanceMatrix.needsUpdate = true;
    if (this.falling.length >= 24) { const old = this.falling.shift()!; this.group.remove(old.pivot); }
    const sp = Math.hypot(vx, vz) || 1, yaw = Math.atan2(vz, vx);
    const pivot = new THREE.Group(), tilt = new THREE.Group(), m = new THREE.Mesh(this.geo, this.mat);
    pivot.position.set(post.x, 0, post.z); pivot.rotation.y = -yaw;
    m.rotation.y = -(post.ang - yaw); m.castShadow = true;
    tilt.add(m); pivot.add(tilt); this.group.add(pivot);
    this.falling.push({ pivot, tilt, th: 0.05, om: clamp(sp / H * 1.4, 0.4, 5), vx: vx * 0.45, vz: vz * 0.45, t: 0, rest: false });
  }

  update(dt: number) {
    for (const f of this.falling) {
      if (f.rest) continue;
      f.t += dt;
      // a falling pole: gravity torque about its base, base skids along the ground
      f.om += 1.71 * Math.sin(f.th) * dt;
      f.th += f.om * dt;
      if (f.th >= Math.PI / 2 - 0.02) {
        f.th = Math.PI / 2 - 0.02;
        if (f.om > 0.6) f.om = -f.om * 0.22; else { f.om = 0; if (Math.hypot(f.vx, f.vz) < 0.1) f.rest = true; }
      }
      const k = Math.exp(-2.5 * dt);
      f.vx *= k; f.vz *= k;
      f.pivot.position.x += f.vx * dt; f.pivot.position.z += f.vz * dt;
      f.tilt.rotation.z = -f.th;
    }
  }
}
