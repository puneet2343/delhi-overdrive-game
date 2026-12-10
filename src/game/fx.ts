import * as THREE from 'three';

/* ---------------------------------------------------------------- textures (drawn once, no downloads) */
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
function canvasTex(size: number, draw: (c: CanvasRenderingContext2D, s: number) => void) {
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  draw(cv.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
/** Cloudy puff: many soft blobs, fading to the edge. */
function smokeTexture() {
  return canvasTex(128, (c, s) => {
    for (let i = 0; i < 42; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.random() * s * 0.2;
      const x = s / 2 + Math.cos(a) * r, y = s / 2 + Math.sin(a) * r, rad = rnd(s * 0.12, s * 0.28);
      const g = c.createRadialGradient(x, y, 0, x, y, rad);
      const v = Math.floor(rnd(200, 255));
      g.addColorStop(0, `rgba(${v},${v},${v},${rnd(0.18, 0.35)})`); g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g; c.beginPath(); c.arc(x, y, rad, 0, Math.PI * 2); c.fill();
    }
  });
}
/** Blood splatter: a ragged centre, droplets and streaks thrown one way. */
function splatTexture() {
  return canvasTex(256, (c, s) => {
    const col = () => `rgba(${Math.floor(rnd(70, 110))},${Math.floor(rnd(0, 8))},${Math.floor(rnd(0, 8))},${rnd(0.85, 0.97)})`;
    const cx = s * 0.4, cy = s / 2;
    for (let i = 0; i < 16; i++) { c.fillStyle = col(); c.beginPath(); c.arc(cx + rnd(-22, 22), cy + rnd(-22, 22), rnd(10, 28), 0, Math.PI * 2); c.fill(); }
    for (let i = 0; i < 46; i++) {
      const a = rnd(-0.9, 0.9) + (Math.random() < 0.25 ? Math.PI : 0), d = rnd(30, s * 0.55);
      const x = cx + Math.cos(a) * d, y = cy + Math.sin(a) * d, r = rnd(1.5, 7) * (1 - d / (s * 0.7));
      c.fillStyle = col();
      c.beginPath(); c.ellipse(x, y, r * rnd(1, 2.6), r, a, 0, Math.PI * 2); c.fill();
      if (Math.random() < 0.35) {   // streak back towards the centre
        c.strokeStyle = col(); c.lineWidth = r * 0.7; c.beginPath(); c.moveTo(x, y); c.lineTo(x - Math.cos(a) * r * 5, y - Math.sin(a) * r * 5); c.stroke();
      }
    }
  });
}
/** Pool: an irregular blob, darker and thicker in the middle. */
function poolTexture() {
  return canvasTex(256, (c, s) => {
    for (let i = 0; i < 26; i++) {
      const a = Math.random() * Math.PI * 2, d = rnd(0, s * 0.22);
      const x = s / 2 + Math.cos(a) * d, y = s / 2 + Math.sin(a) * d, r = rnd(s * 0.1, s * 0.2);
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(62,2,2,0.98)'); g.addColorStop(0.85, 'rgba(92,4,4,0.95)'); g.addColorStop(1, 'rgba(92,4,4,0)');
      c.fillStyle = g; c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
    }
  });
}

/* ---------------------------------------------------------------- particles */
/** Point sprites with per-particle size, colour, alpha and spin; optional texture (one draw call per system). */
class Particles {
  readonly points: THREE.Points;
  private pos: Float32Array; private vel: Float32Array; private col: Float32Array; private size: Float32Array; private rot: Float32Array;
  private life: Float32Array; private max: Float32Array; private grow: Float32Array; private drag: Float32Array; private grav: Float32Array; private spin: Float32Array;
  private rgb0: Float32Array; private rgb1: Float32Array; private a0: Float32Array; private fadeIn: Float32Array;
  private next = 0;
  private geo = new THREE.BufferGeometry();
  readonly mat: THREE.ShaderMaterial;

  constructor(private n: number, additive: boolean, map: THREE.Texture | null = null) {
    this.pos = new Float32Array(n * 3); this.vel = new Float32Array(n * 3);
    this.col = new Float32Array(n * 4); this.size = new Float32Array(n); this.rot = new Float32Array(n);
    this.life = new Float32Array(n); this.max = new Float32Array(n); this.grow = new Float32Array(n);
    this.drag = new Float32Array(n); this.grav = new Float32Array(n); this.spin = new Float32Array(n);
    this.rgb0 = new Float32Array(n * 3); this.rgb1 = new Float32Array(n * 3); this.a0 = new Float32Array(n); this.fadeIn = new Float32Array(n);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('rgba', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('rot', new THREE.BufferAttribute(this.rot, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
    this.mat = new THREE.ShaderMaterial({
      uniforms: { scale: { value: 500 }, map: { value: map } },
      defines: map ? { USE_SPRITE: '' } : {},
      // textured smoke fades out as the camera gets into it (a puff right at the lens is a flat dark smear, not smoke)
      vertexShader: `attribute float size; attribute float rot; attribute vec4 rgba; varying vec4 vC; varying float vR; uniform float scale;
        void main(){ vC = rgba; vR = rot; vec4 mv = modelViewMatrix * vec4(position,1.0);
        #ifdef USE_SPRITE
          vC.a *= clamp((-mv.z - 0.6 - size * 0.35) / (1.2 + size * 0.6), 0.0, 1.0);
        #endif
          gl_PointSize = size * scale / max(0.1, -mv.z); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying vec4 vC; varying float vR; uniform sampler2D map;
        void main(){
          vec2 p = gl_PointCoord - 0.5;
        #ifdef USE_SPRITE
          float c = cos(vR), s = sin(vR); p = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
          vec4 t = texture2D(map, p + 0.5) * step(abs(p.x), 0.5) * step(abs(p.y), 0.5);
          float a = vC.a * t.a; if (a < 0.004) discard; gl_FragColor = vec4(vC.rgb * t.rgb, a);
        #else
          float a = vC.a * smoothstep(0.5, 0.15, length(p)); if (a < 0.01) discard; gl_FragColor = vec4(vC.rgb, a);
        #endif
        }`,
      transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(this.geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 3 : 2;
  }

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, o: {
    life: number; size: number; grow?: number; drag?: number; grav?: number; c0: number; c1?: number; a?: number; spin?: number; fadeIn?: number;
  }) {
    const i = this.next; this.next = (this.next + 1) % this.n;
    this.pos.set([x, y, z], i * 3); this.vel.set([vx, vy, vz], i * 3);
    this.life[i] = o.life; this.max[i] = o.life; this.size[i] = o.size; this.grow[i] = o.grow ?? 0;
    this.drag[i] = o.drag ?? 0; this.grav[i] = o.grav ?? 0; this.a0[i] = o.a ?? 1;
    this.rot[i] = Math.random() * Math.PI * 2; this.spin[i] = o.spin ?? 0; this.fadeIn[i] = o.fadeIn ?? 0.1;
    const c0 = new THREE.Color(o.c0), c1 = new THREE.Color(o.c1 ?? o.c0);
    this.rgb0.set([c0.r, c0.g, c0.b], i * 3); this.rgb1.set([c1.r, c1.g, c1.b], i * 3);
  }

  /** Particles that hit the ground call `land` once (blood drops leave a speck). */
  update(dt: number, land?: (x: number, z: number) => void) {
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) { this.col[i * 4 + 3] = 0; continue; }
      this.life[i] -= dt;
      const k = Math.max(0, 1 - this.drag[i] * dt);
      this.vel[i * 3] *= k; this.vel[i * 3 + 2] *= k; this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * k - this.grav[i] * dt;
      this.pos[i * 3] += this.vel[i * 3] * dt; this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt; this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      if (this.pos[i * 3 + 1] < 0.03 && this.grav[i] > 0) {
        this.pos[i * 3 + 1] = 0.03;
        if (land) { land(this.pos[i * 3], this.pos[i * 3 + 2]); this.life[i] = 0; this.col[i * 4 + 3] = 0; continue; }
        this.vel[i * 3] = this.vel[i * 3 + 1] = this.vel[i * 3 + 2] = 0;
      }
      this.size[i] = Math.max(0, this.size[i] + this.grow[i] * dt);
      this.rot[i] += this.spin[i] * dt;
      const t = 1 - this.life[i] / this.max[i], fi = this.fadeIn[i];
      for (let c = 0; c < 3; c++) this.col[i * 4 + c] = this.rgb0[i * 3 + c] + (this.rgb1[i * 3 + c] - this.rgb0[i * 3 + c]) * t;
      this.col[i * 4 + 3] = this.a0[i] * (t < fi ? t / fi : 1 - ((t - fi) / (1 - fi)) ** 1.6);
    }
    for (const a of ['position', 'rgba', 'size', 'rot']) (this.geo.attributes[a] as THREE.BufferAttribute).needsUpdate = true;
  }
}

const R = (a: number) => (Math.random() - 0.5) * 2 * a;

interface Decal { m: THREE.Mesh; t: number; r: number; grow: number; life: number }

/** Blood, sparks, muzzle flashes, tracers, fire, smoke and explosions. */
export class Effects {
  private glow = new Particles(700, true);
  private soft: Particles;      // textured smoke / dust / mist
  private drops = new Particles(900, false);   // blood droplets (fall and leave specks)
  private decals: Decal[] = [];
  private decalIdx = 0;
  private tracers: { line: THREE.Line; t: number }[] = [];
  light = new THREE.PointLight(0xffb060, 0, 40, 1.6);
  private lightT = 0; private lightMax = 0;
  shake = 0;
  private splatMats: THREE.Material[] = [];
  private poolMat: THREE.Material;
  private speckMat: THREE.Material;
  private plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);

  constructor(private scene: THREE.Scene) {
    this.soft = new Particles(1600, false, smokeTexture());
    scene.add(this.glow.points, this.soft.points, this.drops.points, this.light);
    const decalMat = (map: THREE.Texture) => new THREE.MeshStandardMaterial({
      map, color: 0x9a9a9a, transparent: true, depthWrite: false, roughness: 0.18, metalness: 0.05,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
    });
    for (let i = 0; i < 4; i++) this.splatMats.push(decalMat(splatTexture()));
    this.poolMat = decalMat(poolTexture());
    this.speckMat = new THREE.MeshStandardMaterial({ color: 0x5a0303, roughness: 0.3, transparent: true, opacity: 0.9, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
    for (let i = 0; i < 90; i++) {
      const m = new THREE.Mesh(this.plane, this.poolMat); m.visible = false; m.receiveShadow = true; m.renderOrder = 1; scene.add(m);
      this.decals.push({ m, t: 0, r: 0, grow: 0, life: 0 });
    }
    const tm = new THREE.LineBasicMaterial({ color: 0xffe2a0, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false });
    for (let i = 0; i < 8; i++) {
      const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
      const line = new THREE.Line(g, tm); line.visible = false; line.frustumCulled = false; scene.add(line);
      this.tracers.push({ line, t: 0 });
    }
  }

  setViewport(height: number, fovDeg: number) {
    const s = height / (2 * Math.tan((fovDeg * Math.PI) / 360));
    for (const p of [this.glow, this.soft, this.drops]) p.mat.uniforms.scale.value = s;
  }

  flash(x: number, y: number, z: number, power: number, secs: number) {
    this.light.position.set(x, y, z); this.lightMax = power; this.lightT = secs; this.light.intensity = power;
  }

  muzzle(x: number, y: number, z: number, dx: number, dy: number, dz: number, big = false) {
    // short star-shaped flash: a hot core and a few sparks along the barrel
    this.glow.emit(x, y, z, dx * 2, dy * 2, dz * 2, { life: 0.045, size: big ? 0.55 : 0.32, c0: 0xfff2c0, c1: 0xff8020 });
    for (let i = 0; i < (big ? 7 : 4); i++) {
      const sp = 4 + Math.random() * 10;
      this.glow.emit(x, y, z, dx * sp + R(0.8), dy * sp + R(0.8), dz * sp + R(0.8), { life: 0.05, size: big ? 0.22 : 0.12, c0: 0xffe6a0, c1: 0xff5010 });
    }
    this.soft.emit(x + dx * 0.15, y + dy * 0.15, z + dz * 0.15, dx * 0.8 + R(0.2), 0.35, dz * 0.8 + R(0.2), { life: 1.1, size: 0.18, grow: 0.7, drag: 2.5, c0: 0xd8d4cc, a: 0.22, spin: R(1.5), fadeIn: 0.05 });
    this.flash(x, y, z, big ? 30 : 12, 0.05);
  }

  tracer(ax: number, ay: number, az: number, bx: number, by: number, bz: number) {
    const tr = this.tracers.find((t) => t.t <= 0) ?? this.tracers[0];
    const a = tr.line.geometry.attributes.position as THREE.BufferAttribute;
    a.setXYZ(0, ax, ay, az); a.setXYZ(1, bx, by, bz); a.needsUpdate = true;
    tr.line.visible = true; tr.t = 0.04;
  }

  private decal(x: number, z: number, y: number, size: number, mat: THREE.Material, growSecs: number, life = 90) {
    const d = this.decals[this.decalIdx]; this.decalIdx = (this.decalIdx + 1) % this.decals.length;
    d.m.material = mat; d.m.position.set(x, y + 0.025, z); d.m.rotation.y = Math.random() * Math.PI * 2;
    d.r = size; d.grow = growSecs; d.t = 0; d.life = life;
    d.m.scale.setScalar(growSecs > 0 ? size * 0.1 : size); d.m.visible = true;
    return d;
  }

  /** Hit on a body: red mist, a jet of droplets out of the exit side, splatter on the ground behind. */
  blood(x: number, y: number, z: number, dx: number, dz: number, amount = 1) {
    const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    // mist
    for (let i = 0; i < 2 + amount * 2; i++) {
      this.soft.emit(x + R(0.08), y + R(0.08), z + R(0.08), dx * rnd(0.5, 1.5) + R(0.3), rnd(0, 0.5), dz * rnd(0.5, 1.5) + R(0.3),
        { life: rnd(0.35, 0.6), size: rnd(0.25, 0.45) * Math.sqrt(amount), grow: 1.1, drag: 4, c0: 0x9c0d0d, c1: 0x5a0505, a: 0.75, spin: R(2), fadeIn: 0.04 });
    }
    // droplets: most go with the bullet, some splash back
    for (let i = 0; i < 22 * amount; i++) {
      const back = Math.random() < 0.2 ? -0.6 : 1, sp = rnd(1.5, 5.5);
      this.drops.emit(x, y, z, dx * sp * back + R(1.2), rnd(-0.3, 2.2), dz * sp * back + R(1.2),
        { life: 1.4, size: rnd(0.025, 0.06), grav: 9.8, drag: 0.4, c0: 0x8a0606, c1: 0x5a0303, a: 1, fadeIn: 0.01 });
    }
    // splatter on the ground behind the victim
    for (let i = 0; i < Math.ceil(amount * 1.5); i++) {
      const d = rnd(0.5, 1.8) * amount;
      const dec = this.decal(x + dx * d + R(0.3), z + dz * d + R(0.3), 0, rnd(0.6, 1.2) * Math.min(1.6, amount), this.splatMats[Math.floor(Math.random() * 4)], 0);
      dec.m.rotation.y = -Math.atan2(dz, dx) + R(0.4);   // streaks point away from the shooter
    }
  }

  /** Blood pool that slowly spreads under a body. */
  pool(x: number, z: number, y = 0) {
    this.decal(x, z, y, rnd(1.3, 1.9), this.poolMat, 7);
  }

  impact(x: number, y: number, z: number, dust = true) {
    for (let i = 0; i < 7; i++) this.glow.emit(x, y, z, R(3.5), Math.random() * 3.5, R(3.5), { life: rnd(0.12, 0.25), size: 0.04, grav: 9.8, c0: 0xffd27a, c1: 0xff5000 });
    if (dust) for (let i = 0; i < 3; i++) this.soft.emit(x + R(0.1), y, z + R(0.1), R(0.6), rnd(0.4, 1.2), R(0.6), { life: rnd(0.8, 1.4), size: 0.25, grow: 1.1, drag: 2.5, c0: 0xb3a892, a: 0.5, spin: R(1) });
  }

  /** Shattering car glass: a spray of small bright shards falling. */
  glass(x: number, y: number, z: number, amount = 1) {
    for (let i = 0; i < 26 * amount; i++) this.glow.emit(x + R(0.3), y + R(0.15), z + R(0.3), R(2.2), Math.random() * 1.8, R(2.2), { life: rnd(0.4, 0.9), size: rnd(0.02, 0.05), grav: 9.8, c0: 0xeaf8ff, c1: 0x7f9aa8 });
  }

  /** Smoke column (burning / damaged vehicles, rocket trails). */
  smoke(x: number, y: number, z: number, dark = true, fire = false) {
    // rises fast and leans with a light breeze, so it forms a thinning column instead of a black ball
    this.soft.emit(x + R(0.35), y, z + R(0.35), 0.7 + R(0.3), rnd(2.2, 3.4), 0.35 + R(0.3),
      { life: rnd(2.6, 3.6), size: rnd(0.6, 0.9), grow: 2.3, drag: 0.35, c0: dark ? 0x3f3c39 : 0x8a8783, c1: dark ? 0x8e8a86 : 0xb8b5b0, a: dark ? 0.3 : 0.3, spin: R(0.6), fadeIn: 0.15 });
    if (fire) this.glow.emit(x + R(0.4), y, z + R(0.4), R(0.3), rnd(1.5, 3), R(0.3), { life: rnd(0.35, 0.6), size: rnd(0.6, 1.0), grow: -0.9, c0: 0xffc060, c1: 0xa01800 });
  }

  /** Tyre smoke: low, white, wide, drifting slowly. */
  tyreSmoke(x: number, y: number, z: number, vx: number, vz: number) {
    this.soft.emit(x + R(0.15), y, z + R(0.15), vx * 0.15 + R(0.4), rnd(0.2, 0.6), vz * 0.15 + R(0.4),
      { life: rnd(1.6, 2.4), size: rnd(0.5, 0.8), grow: 2.2, drag: 1.4, c0: 0xe6e4e0, c1: 0xc8c6c2, a: 0.3, spin: R(0.8), fadeIn: 0.15 });
  }

  /** Dust and bits of turf thrown up by tyres on grass / dirt. */
  dust(x: number, y: number, z: number, vx: number, vz: number) {
    this.soft.emit(x + R(0.2), y, z + R(0.2), vx * 0.1 + R(0.5), rnd(0.3, 0.9), vz * 0.1 + R(0.5),
      { life: rnd(1.0, 1.8), size: rnd(0.4, 0.7), grow: 1.8, drag: 1.6, c0: 0x9a8466, c1: 0xb8a586, a: 0.28, spin: R(0.8), fadeIn: 0.1 });
  }

  explosion(x: number, y: number, z: number, size = 1) {
    for (let i = 0; i < 60 * size; i++) {
      const sp = 3 + Math.random() * 9 * size;
      const th = Math.random() * Math.PI * 2, ph = Math.random() * Math.PI * 0.5;
      this.glow.emit(x, y + 0.6, z, Math.cos(th) * Math.cos(ph) * sp, Math.sin(ph) * sp, Math.sin(th) * Math.cos(ph) * sp,
        { life: 0.45 + Math.random() * 0.45, size: 1.3 + Math.random() * 1.5 * size, grow: 1.4, drag: 3.2, c0: 0xffe9a0, c1: 0xc02a00 });
    }
    for (let i = 0; i < 40; i++) this.glow.emit(x, y + 1, z, R(14), 4 + Math.random() * 10, R(14), { life: 1.2, size: 0.07, grav: 9.8, c0: 0xffc060, c1: 0xff3000 });
    for (let i = 0; i < 26 * size; i++) {
      this.soft.emit(x + R(2), y + 1 + Math.random() * 2, z + R(2), R(3), 2 + Math.random() * 3, R(3),
        { life: 3.5 + Math.random() * 2.5, size: 2.2 + Math.random() * 2, grow: 2.6, drag: 1.2, c0: 0x3a3632, c1: 0x8a8580, a: 0.5, spin: R(0.5), fadeIn: 0.05 });
    }
    this.decal(x, z, 0, 3.5 * size, this.scorch, 0, 120);   // scorch mark
    this.flash(x, y + 2, z, 220 * size, 0.45);
    this.shake = Math.max(this.shake, 0.6 * size);
  }
  private scorch = new THREE.MeshStandardMaterial({ color: 0x0c0a08, roughness: 1, transparent: true, opacity: 0.75, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });

  private specks = 0;
  update(dt: number) {
    this.glow.update(dt); this.soft.update(dt);
    this.specks = 0;
    this.drops.update(dt, (x, z) => {   // droplets that land leave small specks (a few per frame)
      if (this.specks++ < 3) this.decal(x, z, 0, rnd(0.12, 0.3), this.splatMats[Math.floor(Math.random() * 4)], 0, 60);
    });
    if (this.lightT > 0) { this.lightT -= dt; this.light.intensity = Math.max(0, this.lightT) > 0 ? this.lightMax * Math.min(1, this.lightT * 8) : 0; }
    for (const d of this.decals) {
      if (!d.m.visible) continue;
      d.t += dt;
      if (d.grow > 0 && d.t < d.grow) d.m.scale.setScalar(d.r * (0.15 + 0.85 * Math.sqrt(d.t / d.grow)));
      if (d.t > d.life) d.m.visible = false;
    }
    for (const t of this.tracers) if (t.t > 0) { t.t -= dt; if (t.t <= 0) t.line.visible = false; }
    this.shake = Math.max(0, this.shake - dt * 1.5);
  }
}
