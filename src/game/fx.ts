import * as THREE from 'three';

/* ---------------------------------------------------------------- textures (drawn once, no downloads) */
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
function canvasTex(size: number, draw: (c: CanvasRenderingContext2D, s: number) => void, w = size) {
  const cv = document.createElement('canvas'); cv.width = w; cv.height = size;
  draw(cv.getContext('2d')!, size);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
/** Smoke: four different billowy puffs in a 2 x 2 atlas (so no two puffs look the same), each built from many
 *  soft lumps of uneven density, then cut to a round soft edge (never a square sprite). */
function smokeAtlas() {
  return canvasTex(256, (c, s) => {
    const h = s / 2;
    for (let f = 0; f < 4; f++) {
      const ox = (f % 2) * h, oy = Math.floor(f / 2) * h, cx = ox + h / 2, cy = oy + h / 2;
      c.save(); c.beginPath(); c.rect(ox, oy, h, h); c.clip();
      // a few big lumps for the shape, then many small ones for the curly detail
      for (let i = 0; i < 90; i++) {
        const big = i < 14, a = Math.random() * Math.PI * 2, r = h * (big ? 0.2 : 0.3) * Math.sqrt(Math.random());
        const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r, rad = big ? rnd(h * 0.16, h * 0.26) : rnd(h * 0.04, h * 0.11);
        const g = c.createRadialGradient(x, y, 0, x, y, rad), v = Math.floor(rnd(big ? 205 : 180, 255));
        g.addColorStop(0, `rgba(${v},${v},${v},${big ? rnd(0.16, 0.3) : rnd(0.08, 0.2)})`); g.addColorStop(1, `rgba(${v},${v},${v},0)`);
        c.fillStyle = g; c.beginPath(); c.arc(x, y, rad, 0, Math.PI * 2); c.fill();
      }
      // round soft edge
      c.globalCompositeOperation = 'destination-in';
      const m = c.createRadialGradient(cx, cy, 0, cx, cy, h / 2);
      m.addColorStop(0, 'rgba(0,0,0,1)'); m.addColorStop(0.55, 'rgba(0,0,0,0.85)'); m.addColorStop(1, 'rgba(0,0,0,0)');
      c.fillStyle = m; c.fillRect(ox, oy, h, h);
      c.restore();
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
/** Muzzle flash seen from behind / the front: hot core and a ring of uneven prongs (n prongs, like the vents of a
 *  flash hider). Every variant has different prong lengths, so no two shots look the same. */
function starTexture(prongs: number, spikiness: number) {
  return canvasTex(128, (c, s) => {
    const m = s / 2;
    c.globalCompositeOperation = 'lighter';
    const a0 = Math.random() * Math.PI;
    for (let i = 0; i < prongs; i++) {
      const a = a0 + (i / prongs) * Math.PI * 2 + rnd(-0.18, 0.18), L = m * rnd(0.55, 0.98) * spikiness, w = m * rnd(0.06, 0.13);
      const g = c.createLinearGradient(m, m, m + Math.cos(a) * L, m + Math.sin(a) * L);
      g.addColorStop(0, 'rgba(255,250,225,0.95)'); g.addColorStop(0.35, 'rgba(255,196,96,0.75)'); g.addColorStop(1, 'rgba(255,110,30,0)');
      c.fillStyle = g; c.beginPath();
      c.moveTo(m + Math.cos(a + Math.PI / 2) * w, m + Math.sin(a + Math.PI / 2) * w);
      c.lineTo(m + Math.cos(a) * L, m + Math.sin(a) * L);
      c.lineTo(m + Math.cos(a - Math.PI / 2) * w, m + Math.sin(a - Math.PI / 2) * w); c.fill();
    }
    const g = c.createRadialGradient(m, m, 0, m, m, m * 0.42);
    g.addColorStop(0, 'rgba(255,255,245,1)'); g.addColorStop(0.3, 'rgba(255,226,150,0.9)'); g.addColorStop(1, 'rgba(255,140,40,0)');
    c.fillStyle = g; c.beginPath(); c.arc(m, m, m * 0.42, 0, Math.PI * 2); c.fill();
  });
}
/** Muzzle flash from the side (+x = out of the barrel, left edge = the muzzle). Shaped like a real one: a small
 *  white-hot primary flash right at the muzzle, a short dark-ish neck, then the big secondary flash (the bulb where
 *  the gas burns with the air), breaking up into uneven tongues. `bulb` 0..1 = where the bulb sits, `width` its
 *  size (a flash hider splits and shrinks it, a brake pushes it out sideways - handled by the jets). */
function sideTexture(bulb = 0.42, width = 1) {
  return canvasTex(64, (c, s) => {
    const W = s * 2, m = s / 2;
    c.globalCompositeOperation = 'lighter';
    const blob = (x: number, y: number, rx: number, ry: number, inner: string, a: number) => {
      const g = c.createRadialGradient(x, y, 0, x, y, Math.max(rx, ry));
      g.addColorStop(0, inner.replace('A', String(a))); g.addColorStop(0.45, inner.replace('A', String(a * 0.5))); g.addColorStop(1, 'rgba(255,90,20,0)');
      c.fillStyle = g; c.save(); c.translate(x, y); c.scale(rx / Math.max(rx, ry), ry / Math.max(rx, ry)); c.beginPath(); c.arc(0, 0, Math.max(rx, ry), 0, Math.PI * 2); c.fill(); c.restore();
    };
    // primary: white-hot, tight, right at the muzzle
    blob(W * 0.05, m, W * 0.09, m * 0.26, 'rgba(255,252,235,A)', 0.95);
    blob(W * 0.13, m, W * 0.1, m * 0.2, 'rgba(255,236,190,A)', 0.6);
    // secondary bulb: wide, orange-yellow, lumpy
    const bx = W * bulb;
    for (let i = 0; i < 9; i++) {
      const x = bx + rnd(-0.1, 0.12) * W, y = m + rnd(-0.22, 0.22) * m * width;
      blob(x, y, W * rnd(0.09, 0.16) * width, m * rnd(0.3, 0.55) * width, `rgba(255,${Math.floor(rnd(170, 215))},${Math.floor(rnd(80, 130))},A)`, rnd(0.3, 0.55));
    }
    blob(bx, m, W * 0.12 * width, m * 0.3 * width, 'rgba(255,240,200,A)', 0.55);
    // tongues licking past the bulb, thinning and reddening
    for (let i = 0; i < 5; i++) {
      const y0 = m + rnd(-0.18, 0.18) * m * width, L = W * rnd(bulb + 0.2, 0.97), y1 = y0 + rnd(-0.35, 0.35) * m;
      const g = c.createLinearGradient(bx, y0, L, y1);
      g.addColorStop(0, 'rgba(255,200,110,0.45)'); g.addColorStop(1, 'rgba(255,80,10,0)');
      c.fillStyle = g; c.beginPath(); c.moveTo(bx, y0 - m * 0.16 * width); c.quadraticCurveTo((bx + L) / 2, (y0 + y1) / 2 + rnd(-4, 4), L, y1); c.lineTo(bx, y0 + m * 0.16 * width); c.fill();
    }
  }, 128);
}
/** Camera-facing hot core of a flash: a white centre with a few short rays (always reads, from any side). */
function coreTexture() {
  return canvasTex(128, (c, s) => {
    const m = s / 2;
    c.globalCompositeOperation = 'lighter';
    for (let i = 0; i < 7; i++) {
      const a = Math.random() * Math.PI * 2, L = m * rnd(0.45, 0.95), w = m * rnd(0.04, 0.08);
      const g = c.createLinearGradient(m, m, m + Math.cos(a) * L, m + Math.sin(a) * L);
      g.addColorStop(0, 'rgba(255,245,215,0.9)'); g.addColorStop(1, 'rgba(255,150,50,0)');
      c.fillStyle = g; c.beginPath();
      c.moveTo(m + Math.cos(a + 1.57) * w, m + Math.sin(a + 1.57) * w); c.lineTo(m + Math.cos(a) * L, m + Math.sin(a) * L); c.lineTo(m + Math.cos(a - 1.57) * w, m + Math.sin(a - 1.57) * w); c.fill();
    }
    const g = c.createRadialGradient(m, m, 0, m, m, m * 0.55);
    g.addColorStop(0, 'rgba(255,255,250,1)'); g.addColorStop(0.18, 'rgba(255,248,220,1)'); g.addColorStop(0.45, 'rgba(255,200,110,0.55)'); g.addColorStop(1, 'rgba(255,120,30,0)');
    c.fillStyle = g; c.beginPath(); c.arc(m, m, m * 0.55, 0, Math.PI * 2); c.fill();
  });
}
/** Soft warm glow round a flash (the light lighting up the gun smoke and the air). */
function haloTexture() {
  return canvasTex(64, (c, s) => {
    const m = s / 2, g = c.createRadialGradient(m, m, 0, m, m, m);
    g.addColorStop(0, 'rgba(255,214,150,0.9)'); g.addColorStop(0.25, 'rgba(255,170,80,0.45)'); g.addColorStop(0.6, 'rgba(255,120,40,0.12)'); g.addColorStop(1, 'rgba(255,100,30,0)');
    c.fillStyle = g; c.fillRect(0, 0, s, s);
  });
}
/** Bullet hole: a black hole with a ragged edge, a ring of crushed fresh material round it (lighter than the
 *  surface: tinted per material by the instance colour), a few chips knocked out of the rim, hairline cracks and a
 *  faint grey powder burn (each hole is turned and sized at random, so a burst never shows the same one twice). */
function holeTexture() {
  return canvasTex(128, (c, s) => {
    const m = s / 2;
    const ragged = (r: number, j: number, n: number) => { c.beginPath(); for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI * 2, rr = r * (1 + rnd(-j, j)); i ? c.lineTo(m + Math.cos(a) * rr, m + Math.sin(a) * rr) : c.moveTo(m + Math.cos(a) * rr, m + Math.sin(a) * rr); } c.closePath(); };
    // powder / dust burn
    let g = c.createRadialGradient(m, m, m * 0.3, m, m, m);
    g.addColorStop(0, 'rgba(60,58,55,0.38)'); g.addColorStop(1, 'rgba(60,58,55,0)');
    c.fillStyle = g; c.fillRect(0, 0, s, s);
    // crushed crater: fresh light material, uneven
    // (kept faint: a bright even ring reads as a flower at a distance)
    ragged(m * 0.46, 0.3, 26); c.fillStyle = 'rgba(214,212,208,0.42)'; c.fill();
    for (let i = 0; i < 4; i++) {   // chips out of the rim
      const a = Math.random() * Math.PI * 2, d = m * rnd(0.36, 0.52), r = m * rnd(0.06, 0.13);
      const v = Math.floor(rnd(170, 225)); c.fillStyle = `rgba(${v},${v - 2},${v - 5},${rnd(0.3, 0.55).toFixed(2)})`;
      c.beginPath(); c.ellipse(m + Math.cos(a) * d, m + Math.sin(a) * d, r * 1.5, r, a, 0, Math.PI * 2); c.fill();
    }
    // shading inside the crater: darker towards the hole (it is a dip)
    g = c.createRadialGradient(m, m, m * 0.12, m, m, m * 0.5);
    g.addColorStop(0, 'rgba(28,27,26,0.95)'); g.addColorStop(0.5, 'rgba(70,68,65,0.55)'); g.addColorStop(1, 'rgba(120,118,114,0)');
    c.fillStyle = g; ragged(m * 0.5, 0.1, 18); c.fill();
    // cracks
    c.strokeStyle = 'rgba(30,30,30,0.75)'; c.lineCap = 'round';
    for (let i = 0; i < 6; i++) {
      let a = Math.random() * Math.PI * 2, x = m + Math.cos(a) * m * 0.2, y = m + Math.sin(a) * m * 0.2;
      c.lineWidth = rnd(0.8, 1.7); c.beginPath(); c.moveTo(x, y);
      const L = rnd(0.45, 0.85) * m;
      for (let k = 0; k < 4; k++) { a += rnd(-0.35, 0.35); x += Math.cos(a) * L / 4; y += Math.sin(a) * L / 4; c.lineTo(x, y); }
      c.stroke();
    }
    // the hole
    ragged(m * 0.19, 0.25, 14); c.fillStyle = 'rgba(8,8,8,1)'; c.fill();
    g = c.createRadialGradient(m, m, m * 0.1, m, m, m * 0.26); g.addColorStop(0, 'rgba(10,10,10,0.9)'); g.addColorStop(1, 'rgba(10,10,10,0)');
    c.fillStyle = g; c.beginPath(); c.arc(m, m, m * 0.26, 0, Math.PI * 2); c.fill();
  });
}

/* ---------------------------------------------------------------- particles */
/** air movement that smoke drifts with (m/s), and the people / vehicles moving through it this frame */
const WIND = { x: 0.7, z: 0.35 };
interface Mover { x: number; y: number; z: number; vx: number; vz: number; r: number }

/** Point sprites with per-particle size, colour, alpha and spin; optional texture atlas (one draw call per system).
 *  `drift` systems (smoke, dust) slow down to the wind instead of to a standstill, rise or sink by buoyancy, swirl
 *  a little and are pushed aside by things moving through them. */
class Particles {
  readonly points: THREE.Points;
  private pos: Float32Array; private vel: Float32Array; private col: Float32Array; private size: Float32Array; private rot: Float32Array; private frame: Float32Array;
  private life: Float32Array; private max: Float32Array; private grow: Float32Array; private drag: Float32Array; private grav: Float32Array; private spin: Float32Array;
  private rgb0: Float32Array; private rgb1: Float32Array; private a0: Float32Array; private fadeIn: Float32Array; private turb: Float32Array;
  private next = 0;
  /** highest slot ever used (the update loop stops there) */
  private hi = 0;
  alive = 0;
  private geo = new THREE.BufferGeometry();
  readonly mat: THREE.ShaderMaterial;
  private time = 0;
  /** dropped in part at lower effects quality (false for the glow: one-off flashes of light) */
  thin = true;

  constructor(private n: number, additive: boolean, map: THREE.Texture | null = null, private drift = false) {
    this.pos = new Float32Array(n * 3); this.vel = new Float32Array(n * 3);
    this.col = new Float32Array(n * 4); this.size = new Float32Array(n); this.rot = new Float32Array(n); this.frame = new Float32Array(n);
    this.life = new Float32Array(n); this.max = new Float32Array(n); this.grow = new Float32Array(n);
    this.drag = new Float32Array(n); this.grav = new Float32Array(n); this.spin = new Float32Array(n);
    this.rgb0 = new Float32Array(n * 3); this.rgb1 = new Float32Array(n * 3); this.a0 = new Float32Array(n); this.fadeIn = new Float32Array(n); this.turb = new Float32Array(n);
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('rgba', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('size', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('rot', new THREE.BufferAttribute(this.rot, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('frame', new THREE.BufferAttribute(this.frame, 1));
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
    this.mat = new THREE.ShaderMaterial({
      uniforms: { scale: { value: 500 }, map: { value: map } },
      defines: map ? { USE_SPRITE: '' } : {},
      // textured smoke fades out as the camera gets into it (a puff right at the lens is a flat dark smear, not smoke)
      vertexShader: `attribute float size; attribute float rot; attribute float frame; attribute vec4 rgba; varying vec4 vC; varying float vR; varying vec2 vF; uniform float scale;
        void main(){ vC = rgba; vR = rot; vF = vec2(mod(frame, 2.0), floor(frame / 2.0)) * 0.5; vec4 mv = modelViewMatrix * vec4(position,1.0);
        #ifdef USE_SPRITE
          vC.a *= clamp((-mv.z - 0.6 - size * 0.35) / (1.2 + size * 0.6), 0.0, 1.0);
        #endif
          gl_PointSize = rgba.a <= 0.0 ? 0.0 : size * scale / max(0.1, -mv.z); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `varying vec4 vC; varying float vR; varying vec2 vF; uniform sampler2D map;
        void main(){
          vec2 p = gl_PointCoord - 0.5;
        #ifdef USE_SPRITE
          // lit from above: the top of each puff a little brighter than its underside (reads as a volume, not a disc)
          float sh = mix(1.1, 0.74, gl_PointCoord.y);
          float c = cos(vR), s = sin(vR); p = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
          vec4 t = texture2D(map, vF + (p + 0.5) * 0.5) * step(abs(p.x), 0.5) * step(abs(p.y), 0.5);
          float a = vC.a * t.a; if (a < 0.004) discard; gl_FragColor = vec4(vC.rgb * t.rgb * sh, a);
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
    life: number; size: number; grow?: number; drag?: number; grav?: number; c0: number; c1?: number; a?: number; spin?: number; fadeIn?: number; turb?: number;
  }) {
    // lower effects quality (settings): fewer of the small bits (smoke, dust, debris, drops); flashes stay whole
    if (this.thin && Effects.quality < 1 && Math.random() > Effects.quality) return;
    const i = this.next; this.next = (this.next + 1) % this.n;
    if (i >= this.hi) this.hi = i + 1;
    const i3 = i * 3;
    this.pos[i3] = x; this.pos[i3 + 1] = y; this.pos[i3 + 2] = z;
    this.vel[i3] = vx; this.vel[i3 + 1] = vy; this.vel[i3 + 2] = vz;
    this.life[i] = o.life; this.max[i] = o.life; this.size[i] = o.size; this.grow[i] = o.grow ?? 0;
    this.drag[i] = o.drag ?? 0; this.grav[i] = o.grav ?? 0; this.a0[i] = o.a ?? 1; this.turb[i] = o.turb ?? 0;
    this.rot[i] = Math.random() * Math.PI * 2; this.spin[i] = o.spin ?? 0; this.fadeIn[i] = o.fadeIn ?? 0.1;
    this.frame[i] = Math.floor(Math.random() * 4);
    const c0 = o.c0, c1 = o.c1 ?? o.c0;
    // hex -> linear-ish 0..1 (the shader output goes through the same colour path as before)
    this.rgb0[i3] = ((c0 >> 16) & 255) / 255; this.rgb0[i3 + 1] = ((c0 >> 8) & 255) / 255; this.rgb0[i3 + 2] = (c0 & 255) / 255;
    this.rgb1[i3] = ((c1 >> 16) & 255) / 255; this.rgb1[i3 + 1] = ((c1 >> 8) & 255) / 255; this.rgb1[i3 + 2] = (c1 & 255) / 255;
    this.dirtyFrame = true;
  }
  private dirtyFrame = false;

  /** Particles that hit the ground call `land` once (blood drops leave a speck). */
  update(dt: number, land?: (x: number, z: number) => void, movers?: Mover[]) {
    this.time += dt;
    let alive = 0;
    const P = this.pos, V = this.vel, drift = this.drift;
    for (let i = 0; i < this.hi; i++) {
      if (this.life[i] <= 0) { this.col[i * 4 + 3] = 0; continue; }
      alive++;
      this.life[i] -= dt;
      const i3 = i * 3, k = Math.max(0, 1 - this.drag[i] * dt);
      if (drift) {
        // slows down to the breeze, not to a standstill; a slow swirl so puffs curl and spread instead of moving as a block
        const tb = this.turb[i];
        V[i3] = WIND.x + (V[i3] - WIND.x) * k; V[i3 + 2] = WIND.z + (V[i3 + 2] - WIND.z) * k;
        if (tb) {
          const ph = i * 1.7 + this.time;
          V[i3] += Math.sin(ph * 1.3 + P[i3 + 1]) * tb * dt; V[i3 + 2] += Math.cos(ph * 1.1 + P[i3]) * tb * dt;
          V[i3 + 1] += Math.sin(ph * 0.9) * tb * 0.5 * dt;
        }
        if (movers) for (const m of movers) {   // a car or a person passing through pushes the smoke aside / drags it along
          const dx = P[i3] - m.x, dz = P[i3 + 2] - m.z;
          if (Math.abs(dx) > m.r || Math.abs(dz) > m.r || P[i3 + 1] > m.y + 2.5) continue;
          const d = Math.hypot(dx, dz);
          if (d > m.r) continue;
          const f = (1 - d / m.r) * dt * 6;
          V[i3] += (m.vx * 0.6 + dx / (d || 1) * 1.5) * f; V[i3 + 2] += (m.vz * 0.6 + dz / (d || 1) * 1.5) * f; V[i3 + 1] += 0.4 * f;
        }
      } else { V[i3] *= k; V[i3 + 2] *= k; }
      V[i3 + 1] = V[i3 + 1] * k - this.grav[i] * dt;
      P[i3] += V[i3] * dt; P[i3 + 1] += V[i3 + 1] * dt; P[i3 + 2] += V[i3 + 2] * dt;
      if (P[i3 + 1] < 0.03 && this.grav[i] > 0) {
        P[i3 + 1] = 0.03;
        if (land) { land(P[i3], P[i3 + 2]); this.life[i] = 0; this.col[i * 4 + 3] = 0; continue; }
        V[i3] = V[i3 + 1] = V[i3 + 2] = 0;
      }
      this.size[i] = Math.max(0, this.size[i] + this.grow[i] * dt * (drift ? Math.max(0.25, this.life[i] / this.max[i]) : 1));
      this.rot[i] += this.spin[i] * dt;
      const t = 1 - this.life[i] / this.max[i], fi = this.fadeIn[i];
      for (let c = 0; c < 3; c++) this.col[i * 4 + c] = this.rgb0[i3 + c] + (this.rgb1[i3 + c] - this.rgb0[i3 + c]) * t;
      this.col[i * 4 + 3] = this.a0[i] * (t < fi ? t / fi : 1 - ((t - fi) / (1 - fi)) ** 1.6);
    }
    // nothing alive and nothing new: skip the upload
    if (alive || this.alive) {
      for (const a of ['position', 'rgba', 'size', 'rot']) {
        const at = this.geo.attributes[a] as THREE.BufferAttribute;
        at.clearUpdateRanges(); at.addUpdateRange(0, this.hi * at.itemSize); at.needsUpdate = true;
      }
    }
    if (this.dirtyFrame) { (this.geo.attributes.frame as THREE.BufferAttribute).needsUpdate = true; this.dirtyFrame = false; }
    this.alive = alive;
    this.points.visible = alive > 0;
    if (!alive) this.hi = Math.min(this.hi, this.next);
  }
}

/** Sparks and hot fragments as short streaks along their flight (a point sprite cannot show the motion blur that
 *  makes a spark read as a spark). One draw call. */
class Streaks {
  readonly lines: THREE.LineSegments;
  private pos: Float32Array; private col: Float32Array; private vel: Float32Array;
  private life: Float32Array; private max: Float32Array; private len: Float32Array; private rgb: Float32Array; private g: Float32Array;
  private next = 0; private hi = 0; private alive = 0;
  constructor(private n: number) {
    this.pos = new Float32Array(n * 6); this.col = new Float32Array(n * 8); this.vel = new Float32Array(n * 3);
    this.life = new Float32Array(n); this.max = new Float32Array(n); this.len = new Float32Array(n); this.rgb = new Float32Array(n * 3); this.g = new Float32Array(n);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute('rgba', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
    const mat = new THREE.ShaderMaterial({
      vertexShader: 'attribute vec4 rgba; varying vec4 vC; void main(){ vC = rgba; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'varying vec4 vC; void main(){ if (vC.a < 0.01) discard; gl_FragColor = vec4(vC.rgb * vC.a, 1.0); }',
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false,
    });
    this.lines = new THREE.LineSegments(geo, mat);
    this.lines.frustumCulled = false; this.lines.renderOrder = 4;
  }
  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, color: number, len = 0.016, grav = 9.8) {
    if (Effects.quality < 1 && Math.random() > Math.max(0.35, Effects.quality)) return;
    const i = this.next; this.next = (this.next + 1) % this.n;
    if (i >= this.hi) this.hi = i + 1;
    this.pos[i * 6] = this.pos[i * 6 + 3] = x; this.pos[i * 6 + 1] = this.pos[i * 6 + 4] = y; this.pos[i * 6 + 2] = this.pos[i * 6 + 5] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.life[i] = this.max[i] = life; this.len[i] = len; this.g[i] = grav;
    this.rgb[i * 3] = ((color >> 16) & 255) / 255; this.rgb[i * 3 + 1] = ((color >> 8) & 255) / 255; this.rgb[i * 3 + 2] = (color & 255) / 255;
  }
  update(dt: number) {
    let alive = 0;
    const P = this.pos, V = this.vel, C = this.col;
    for (let i = 0; i < this.hi; i++) {
      if (this.life[i] <= 0) { C[i * 8 + 3] = C[i * 8 + 7] = 0; continue; }
      alive++;
      this.life[i] -= dt;
      const i3 = i * 3, i6 = i * 6;
      V[i3 + 1] -= this.g[i] * dt;
      V[i3] *= 1 - 0.6 * dt; V[i3 + 2] *= 1 - 0.6 * dt;
      let x = P[i6] + V[i3] * dt, y = P[i6 + 1] + V[i3 + 1] * dt, z = P[i6 + 2] + V[i3 + 2] * dt;
      if (y < 0.05 && V[i3 + 1] < 0) { y = 0.05; V[i3 + 1] *= -0.3; V[i3] *= 0.55; V[i3 + 2] *= 0.55; }   // skips off the road
      P[i6] = x; P[i6 + 1] = y; P[i6 + 2] = z;
      const L = this.len[i];
      P[i6 + 3] = x - V[i3] * L; P[i6 + 4] = y - V[i3 + 1] * L; P[i6 + 5] = z - V[i3 + 2] * L;
      // white hot -> orange -> dull red as it cools
      const t = 1 - this.life[i] / this.max[i], a = 1 - t * t;
      const r = this.rgb[i3], g = this.rgb[i3 + 1] * (1 - 0.55 * t), b = this.rgb[i3 + 2] * (1 - 0.9 * t);
      C[i * 8] = r; C[i * 8 + 1] = g; C[i * 8 + 2] = b; C[i * 8 + 3] = a;
      C[i * 8 + 4] = r; C[i * 8 + 5] = g * 0.7; C[i * 8 + 6] = b * 0.5; C[i * 8 + 7] = 0;   // the tail fades out
    }
    const geo = this.lines.geometry;
    if (alive || this.alive) {
      for (const a of ['position', 'rgba']) {
        const at = geo.attributes[a] as THREE.BufferAttribute;
        at.clearUpdateRanges(); at.addUpdateRange(0, this.hi * 2 * at.itemSize); at.needsUpdate = true;
      }
    }
    this.alive = alive;
    this.lines.visible = alive > 0;
    if (!alive) this.hi = Math.min(this.hi, this.next);
  }
}

const R = (a: number) => (Math.random() - 0.5) * 2 * a;

interface Decal { m: THREE.Mesh; t: number; r: number; grow: number; life: number }

/** What a bullet hit. Each reacts differently (dust, chips, sparks, splinters, dirt, glass). */
export type Surface = 'concrete' | 'asphalt' | 'metal' | 'glass' | 'wood' | 'soil' | 'tyre';

/** Muzzle flash personality per weapon: flame length / width (m), front star size (m), how many star prongs
 *  (the flash hider), camera-facing core and glow sizes (m), light power, how long it shows (s), smoke puffs and their
 *  size, sparks of burning powder, side jets (a muzzle brake), back blast (the rocket launcher), colour of the flame,
 *  where the secondary bulb sits along the flame (0..1) and how fat it is. */
interface FlashDef { len: number; wid: number; star: number; prongs: number; core: number; halo: number; light: number; life: number; smoke: number; smokeSize: number; sparks: number; side?: number; back?: boolean; hue: number; bulb: number; bw: number }
const FLASH: Record<string, FlashDef> = {
  // .50 hand cannon: a big round fireball for a handgun
  pistol: { len: 0.26, wid: 0.15, star: 0.24, prongs: 5, core: 0.2, halo: 0.75, light: 12, life: 0.05, smoke: 3, smokeSize: 0.13, sparks: 4, hue: 0xffd9a0, bulb: 0.42, bw: 1.05 },
  // short barrel, fast: small sharp spikes, little smoke each shot
  uzi: { len: 0.17, wid: 0.09, star: 0.16, prongs: 4, core: 0.13, halo: 0.42, light: 7, life: 0.032, smoke: 1, smokeSize: 0.1, sparks: 2, hue: 0xffe0b0, bulb: 0.32, bw: 0.75 },
  // slant brake: three long prongs, a fat orange bulb pushed forward and up
  ak: { len: 0.52, wid: 0.21, star: 0.38, prongs: 3, core: 0.28, halo: 1.05, light: 17, life: 0.048, smoke: 3, smokeSize: 0.16, sparks: 6, hue: 0xffc070, bulb: 0.5, bw: 1.15 },
  // birdcage flash hider: small, split, whiter
  m416: { len: 0.3, wid: 0.12, star: 0.27, prongs: 6, core: 0.2, halo: 0.62, light: 12, life: 0.04, smoke: 2, smokeSize: 0.14, sparks: 3, hue: 0xffe2b0, bulb: 0.28, bw: 0.7 },
  // 12 gauge: a wide ball of fire, burning powder thrown far, a lot of smoke
  shotgun: { len: 0.72, wid: 0.36, star: 0.46, prongs: 7, core: 0.44, halo: 1.55, light: 24, life: 0.065, smoke: 8, smokeSize: 0.24, sparks: 14, hue: 0xffb860, bulb: 0.46, bw: 1.3 },
  // muzzle brake: the gas goes out sideways in two jets, a sharp bright core, a cloud of dust
  sniper: { len: 0.46, wid: 0.17, star: 0.3, prongs: 4, core: 0.34, halo: 1.25, light: 26, life: 0.06, smoke: 6, smokeSize: 0.2, sparks: 5, side: 0.5, hue: 0xffd090, bulb: 0.36, bw: 0.85 },
  // six barrels: a steady flicker of medium flashes
  minigun: { len: 0.32, wid: 0.13, star: 0.21, prongs: 5, core: 0.19, halo: 0.6, light: 11, life: 0.03, smoke: 1, smokeSize: 0.12, sparks: 2, hue: 0xffd090, bulb: 0.38, bw: 0.9 },
  rpg: { len: 0.85, wid: 0.45, star: 0.52, prongs: 8, core: 0.6, halo: 2.3, light: 36, life: 0.11, smoke: 6, smokeSize: 0.3, sparks: 10, back: true, hue: 0xffb050, bulb: 0.45, bw: 1.3 },
};

/** One muzzle flash: two crossed flame planes along the barrel (seen from the side), a star across it (seen from
 *  behind / in front), a hot core and a soft glow that always face the camera; additive, drawn for a couple of
 *  frames. Pooled. */
class Flash {
  readonly g = new THREE.Group();
  readonly side: THREE.Mesh[] = []; readonly front: THREE.Mesh; readonly jets: THREE.Mesh[] = [];
  readonly core: THREE.Sprite; readonly halo: THREE.Sprite;
  t = 0; life = 0; def: FlashDef = FLASH.pistol; private len = 1; private bright = 1;
  /** drawn at least once, however long the frame (at 20 fps a 40 ms flash would otherwise never be seen) */
  private fresh = false;
  constructor(sideGeo: THREE.BufferGeometry, frontGeo: THREE.BufferGeometry, coreTex: THREE.Texture, haloTex: THREE.Texture) {
    const mk = () => new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false, fog: false });
    for (let i = 0; i < 2; i++) { const m = new THREE.Mesh(sideGeo, mk()); m.rotation.x = i * Math.PI / 2; this.side.push(m); this.g.add(m); }
    this.front = new THREE.Mesh(frontGeo, mk()); this.front.rotation.y = Math.PI / 2; this.g.add(this.front);
    for (let i = 0; i < 2; i++) { const m = new THREE.Mesh(sideGeo, mk()); m.rotation.set(0, (i ? -1 : 1) * Math.PI / 2, 0); this.jets.push(m); this.g.add(m); }
    const sp = (map: THREE.Texture) => new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, fog: false }));
    this.halo = sp(haloTex); this.core = sp(coreTex);
    this.g.add(this.halo, this.core);
    for (const m of [...this.side, this.front, ...this.jets, this.halo, this.core]) { m.renderOrder = 5; m.frustumCulled = false; }
    this.halo.renderOrder = 4;
    this.g.visible = false;
  }
  fire(def: FlashDef, sideTex: THREE.Texture[], starTex: THREE.Texture[]) {
    this.def = def; this.t = 0; this.life = def.life * rnd(0.85, 1.2); this.len = rnd(0.72, 1.18); this.bright = rnd(0.8, 1.1);
    const pick = (a: THREE.Texture[]) => a[Math.floor(Math.random() * a.length)];
    const tint = new THREE.Color(def.hue);
    for (const m of this.side) { const mt = m.material as THREE.MeshBasicMaterial; mt.map = pick(sideTex); mt.color.copy(tint); }
    const fm = this.front.material as THREE.MeshBasicMaterial; fm.map = pick(starTex); fm.color.copy(tint);
    for (const m of this.jets) { const mt = m.material as THREE.MeshBasicMaterial; mt.map = pick(sideTex); mt.color.copy(tint); m.visible = !!def.side; }
    (this.core.material as THREE.SpriteMaterial).rotation = Math.random() * Math.PI * 2;
    (this.halo.material as THREE.SpriteMaterial).color.copy(tint);
    this.core.position.set(def.len * 0.08, 0, 0); this.halo.position.set(def.len * 0.3, 0, 0);
    this.g.rotateX(Math.random() * Math.PI * 2);   // a different roll about the barrel every shot
    this.g.visible = true; this.fresh = true;
    this.step(0);
  }
  /** flares to full size at once, the core dies first, the flame shrinks back towards the muzzle as it fades */
  step(dt: number) {
    if (!this.g.visible) return;
    if (this.fresh) { this.fresh = false; dt = 0; }
    this.t += dt;
    const u = this.t / this.life;
    if (u >= 1) { this.g.visible = false; return; }
    const d = this.def, grow = Math.min(1, 0.6 + u * 3.5), fade = (u < 0.3 ? 1 : 1 - (u - 0.3) / 0.7) * this.bright;
    for (const m of this.side) { m.scale.set(d.len * this.len * grow * (1 - u * 0.25), d.wid * grow, 1); (m.material as THREE.MeshBasicMaterial).opacity = fade; }
    this.front.scale.setScalar(d.star * grow * (0.9 + this.len * 0.1)); (this.front.material as THREE.MeshBasicMaterial).opacity = fade * 0.95;
    if (d.side) for (const m of this.jets) { m.scale.set(d.side * grow, d.wid * 0.7 * grow, 1); (m.material as THREE.MeshBasicMaterial).opacity = fade * 0.85; }
    const cf = Math.max(0, 1 - u * 1.6);
    this.core.scale.setScalar(d.core * (0.85 + 0.3 * this.len) * (1 - u * 0.4)); (this.core.material as THREE.SpriteMaterial).opacity = cf;
    this.halo.scale.setScalar(d.halo * (0.8 + 0.4 * u)); (this.halo.material as THREE.SpriteMaterial).opacity = 0.32 * fade;
  }
}

/** Blood, sparks, muzzle flashes, tracers, impacts, fire, smoke and explosions. Everything is pooled: a fixed
 *  number of particles, flashes, tracers and bullet holes, reused oldest-first, so nothing builds up. */
export class Effects {
  /** Effects quality 0..1 (graphics settings): below 1 a share of smoke / dust / debris / sparks is skipped.
   *  Muzzle flashes, lights, tracers, bullet holes and blood decals are always kept. */
  static quality = 1;
  private glow = (() => { const p = new Particles(700, true); p.thin = false; return p; })();
  private soft: Particles;      // textured smoke / dust / mist (drifts with the wind)
  private drops = new Particles(900, false);   // blood droplets (fall and leave specks)
  private chips = new Particles(500, false);   // debris: concrete chips, tar, dirt, splinters
  private sparks = new Streaks(420);
  private decals: Decal[] = [];
  private decalIdx = 0;
  private tracers: { m: THREE.Mesh; t: number; ax: number; ay: number; az: number; bx: number; by: number; bz: number; len: number; dist: number }[] = [];
  private flashes: Flash[] = [];
  private flashIdx = 0;
  private sideTex: Record<string, THREE.Texture[]> = {}; private starTex: Record<number, THREE.Texture[]> = {};
  /** one light shared by gunfire and blasts (a bigger flash takes it over; a weaker one waits) */
  light = new THREE.PointLight(0xffb060, 0, 40, 1.6);
  private lightT = 0; private lightMax = 0; private lightDur = 1;
  shake = 0;
  private splatMats: THREE.Material[] = [];
  private poolMat: THREE.Material;
  private speckMat: THREE.Material;
  private plane = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  private holes: THREE.InstancedMesh;
  private holeT: Float32Array;
  private holeIdx = 0;
  private movers: Mover[] = [];

  /** everything this adds to the scene (hidden while the surface probe looks for a wall) */
  readonly own: THREE.Object3D[] = [];
  constructor(private scene: THREE.Scene) {
    const n0 = scene.children.length;
    this.soft = new Particles(1600, false, smokeAtlas(), true);
    scene.add(this.glow.points, this.soft.points, this.drops.points, this.chips.points, this.sparks.lines, this.light);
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
    // tracers: a short glowing streak that flies down the line of fire (two crossed strips, bright head)
    const tg = new THREE.PlaneGeometry(1, 1, 1, 1).translate(-0.5, 0, 0);
    // k: 1 at the head (x = 0), 0 at the tail (x = -1)
    tg.setAttribute('k', new THREE.BufferAttribute(new Float32Array([0, 1, 0, 1]), 1));
    const tm = new THREE.ShaderMaterial({
      uniforms: { op: { value: 0.75 } },
      vertexShader: 'attribute float k; varying float vK; varying vec2 vU; void main(){ vK = k; vU = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
      fragmentShader: 'varying float vK; varying vec2 vU; uniform float op; void main(){ float e = 1.0 - abs(vU.y - 0.5) * 2.0; float a = pow(vK, 2.0) * e * e * op; gl_FragColor = vec4(vec3(1.0, 0.84, 0.58) * a, 1.0); }',
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false,
    });
    for (let i = 0; i < 14; i++) {
      const g = new THREE.Group(), a = new THREE.Mesh(tg, tm), b = new THREE.Mesh(tg, tm);
      b.rotation.x = Math.PI / 2; g.add(a, b);
      const m = g as unknown as THREE.Mesh;
      m.visible = false; m.frustumCulled = false; a.frustumCulled = b.frustumCulled = false; a.renderOrder = b.renderOrder = 4;
      scene.add(g);
      this.tracers.push({ m, t: 0, ax: 0, ay: 0, az: 0, bx: 0, by: 0, bz: 0, len: 4, dist: 0 });
    }
    // muzzle flashes
    const sideGeo = new THREE.PlaneGeometry(1, 1).translate(0.5, 0, 0), frontGeo = new THREE.PlaneGeometry(1, 1);
    const coreTex = coreTexture(), haloTex = haloTexture();
    for (let i = 0; i < 6; i++) { const f = new Flash(sideGeo, frontGeo, coreTex, haloTex); scene.add(f.g); this.flashes.push(f); }
    // every gun's flash pictures made now, and each one on a hidden speck the loading warm-up draws once: the
    // first shot of a gun then never waits for a picture or a shader to reach the graphics chip
    const warmTex: THREE.Texture[] = [];
    for (const d of Object.values(FLASH)) warmTex.push(...this.sides(d), ...this.stars(d.prongs));
    for (const f of this.flashes) {
      for (const m of [...f.side, ...f.jets]) (m.material as THREE.MeshBasicMaterial).map = warmTex[0];
      (f.front.material as THREE.MeshBasicMaterial).map = this.stars(FLASH.pistol.prongs)[0];
    }
    for (const t of new Set(warmTex)) {
      const m = new THREE.Mesh(sideGeo, new THREE.MeshBasicMaterial({ map: t, transparent: true, opacity: 0, depthWrite: false }));
      m.scale.setScalar(1e-4); m.visible = false; scene.add(m);
    }
    // bullet holes on walls, the ground, posts and trees: one instanced mesh, tinted per material
    const hm = new THREE.MeshStandardMaterial({ map: holeTexture(), transparent: true, depthWrite: false, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });
    this.holes = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), hm, 180);
    this.holes.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.holes.setColorAt(0, new THREE.Color(1, 1, 1));
    this.holes.count = 0; this.holes.frustumCulled = false; this.holes.receiveShadow = true; this.holes.renderOrder = 1;
    this.holeT = new Float32Array(180);
    scene.add(this.holes);
    this.own.push(...scene.children.slice(n0).filter((o) => o !== this.light));
  }

  /** side-flame pictures for one flash shape (three variants each, made the first time that gun fires) */
  private sides(def: FlashDef) {
    const k = `${def.bulb}|${def.bw}`;
    let a = this.sideTex[k];
    if (!a) { a = this.sideTex[k] = []; for (let i = 0; i < 3; i++) a.push(sideTexture(def.bulb, def.bw)); }
    return a;
  }
  private stars(prongs: number) {
    let a = this.starTex[prongs];
    if (!a) { a = this.starTex[prongs] = []; for (let i = 0; i < 3; i++) a.push(starTexture(prongs, prongs <= 3 ? 1 : 0.85)); }
    return a;
  }

  setViewport(height: number, fovDeg: number) {
    const s = height / (2 * Math.tan((fovDeg * Math.PI) / 360));
    for (const p of [this.glow, this.soft, this.drops, this.chips]) p.mat.uniforms.scale.value = s;
  }

  /** People / vehicles moving through smoke this frame (pushes it aside). */
  setMovers(list: Mover[]) { this.movers = list; }

  /** A burst of light. A stronger one in progress is not cut short by a weaker one. */
  flash(x: number, y: number, z: number, power: number, secs: number) {
    if (this.lightT > 0 && this.light.intensity > power) return;
    this.light.position.set(x, y, z); this.lightMax = power; this.lightT = secs; this.lightDur = secs; this.light.intensity = power; this.lightFresh = true;
  }
  private lightFresh = false;

  /** Muzzle flash, light, smoke and burning powder for one shot. `kind` = weapon id (each has its own flash);
   *  true / false = a heavy / light generic gun (older callers). */
  muzzle(x: number, y: number, z: number, dx: number, dy: number, dz: number, kind: boolean | string = false) {
    const def = typeof kind === 'string' ? FLASH[kind] ?? FLASH.pistol : kind ? FLASH.shotgun : FLASH.pistol;
    const f = this.flashes[this.flashIdx]; this.flashIdx = (this.flashIdx + 1) % this.flashes.length;
    f.g.position.set(x, y, z);
    f.g.quaternion.setFromUnitVectors(X_AXIS, TMP.set(dx, dy, dz).normalize());
    f.fire(def, this.sides(def), this.stars(def.prongs));
    // light a little in front of the muzzle: lights up the shooter's hands, the ground and walls close by
    this.flash(x + dx * 0.3, y + dy * 0.3, z + dz * 0.3, def.light * rnd(0.85, 1.15), def.life * 1.3);
    // burning powder thrown out with the gas
    for (let i = 0; i < def.sparks; i++) {
      const sp = rnd(6, 16);
      this.sparks.emit(x, y, z, dx * sp + R(1.4), dy * sp + R(1.4) + 0.4, dz * sp + R(1.4), rnd(0.06, 0.16), 0xffd890, 0.012, 3);
    }
    // gun smoke: a stretched jet of thin wisps along the line of fire (the gas slows within a stride), then each wisp
    // rises a little, curls and thins out on the breeze. More, fainter puffs instead of one ball.
    const big = def === FLASH.shotgun || def === FLASH.rpg ? 1.4 : 1, reach = 0.12 + def.len * 0.9;
    for (let i = 0; i < Math.round(def.smoke * 1.7); i++) {
      const along = rnd(0.03, reach), sp = rnd(0.25, 1.8) * big;
      this.soft.emit(x + dx * along, y + dy * along, z + dz * along, dx * sp + R(0.18), dy * sp + rnd(0.12, 0.3), dz * sp + R(0.18),
        { life: rnd(1.6, 3.2), size: def.smokeSize * rnd(0.55, 1.05), grow: def.smokeSize * rnd(2.2, 3.2), drag: 3.2, c0: 0xe2ded6, c1: 0xcdc9c2,
          a: rnd(0.1, 0.19) * (def === FLASH.uzi || def === FLASH.minigun ? 0.8 : 1), spin: R(0.9), fadeIn: 0.05, turb: 0.85 });
    }
    // a muzzle brake throws gas to both sides: a flat puff of dust either side
    if (def.side) {
      const rx = -dz, rz = dx, rl = Math.hypot(rx, rz) || 1;
      for (const s of [1, -1]) for (let i = 0; i < 2; i++)
        this.soft.emit(x, y, z, rx / rl * s * rnd(1.5, 3), rnd(0, 0.3), rz / rl * s * rnd(1.5, 3), { life: rnd(1, 1.7), size: 0.16, grow: 0.55, drag: 4, c0: 0xd6d2ca, a: 0.2, spin: R(1), fadeIn: 0.04, turb: 0.4 });
    }
    // rocket launcher: the back blast, a long jet of flame and a big cloud of smoke and dust behind the shooter
    if (def.back) {
      for (let i = 0; i < 18; i++) {
        const sp = rnd(4, 14);
        this.glow.emit(x - dx * 1.1, y - dy * 1.1, z - dz * 1.1, -dx * sp + R(1.5), -dy * sp + R(1.2), -dz * sp + R(1.5), { life: rnd(0.08, 0.2), size: rnd(0.35, 0.8), grow: 1.5, drag: 6, c0: 0xffe0a0, c1: 0xff6010 });
      }
      for (let i = 0; i < 14; i++) {
        const sp = rnd(2, 9);
        this.soft.emit(x - dx * 1.2, y - dy * 1.2, z - dz * 1.2, -dx * sp + R(1.5), -dy * sp + R(0.8) + 0.3, -dz * sp + R(1.5),
          { life: rnd(2.5, 4.2), size: rnd(0.5, 0.9), grow: 1.6, drag: 2.2, c0: 0xcfc9bf, c1: 0xb0aaa0, a: rnd(0.3, 0.45), spin: R(0.6), fadeIn: 0.03, turb: 0.6 });
      }
    }
  }

  /** Thin smoke curling off a hot barrel after a long burst. */
  wisp(x: number, y: number, z: number, heat: number) {
    this.soft.emit(x + R(0.01), y, z + R(0.01), R(0.05), rnd(0.25, 0.45), R(0.05),
      { life: rnd(1.2, 1.9), size: 0.035, grow: 0.2, drag: 1.2, c0: 0xe4e2de, a: 0.1 + 0.12 * Math.min(1, heat), spin: R(0.6), fadeIn: 0.15, turb: 0.9 });
  }

  /** A bullet's glowing streak flying from the muzzle to where it lands (about 500 m/s on screen). */
  tracer(ax: number, ay: number, az: number, bx: number, by: number, bz: number, strength = 1) {
    let tr = this.tracers[0];
    for (const t of this.tracers) if (t.t <= 0) { tr = t; break; }
    const dist = Math.hypot(bx - ax, by - ay, bz - az);
    if (dist < 0.5) return;
    tr.ax = ax; tr.ay = ay; tr.az = az; tr.bx = bx; tr.by = by; tr.bz = bz; tr.dist = dist;
    tr.len = Math.min(dist, rnd(2, 3.5)); tr.t = 1e-4;
    const m = tr.m;
    m.quaternion.setFromUnitVectors(X_AXIS, TMP.set(bx - ax, by - ay, bz - az).normalize());
    m.rotateX(Math.random() * Math.PI);
    m.userData.w = 0.014 * strength;
    m.visible = true;
  }
  private stepTracers(dt: number) {
    for (const tr of this.tracers) {
      if (tr.t <= 0) continue;
      tr.t += dt;
      // the streak runs into the target: the head stops there, the tail keeps going until it gets there too
      const run = tr.t * 520, head = Math.min(tr.dist, run), tail = Math.max(0, run - tr.len);
      if (tail >= tr.dist - 0.01) { tr.t = 0; tr.m.visible = false; continue; }
      const u = head / tr.dist;
      tr.m.position.set(tr.ax + (tr.bx - tr.ax) * u, tr.ay + (tr.by - tr.ay) * u, tr.az + (tr.bz - tr.az) * u);
      tr.m.scale.set(Math.max(0.01, head - tail), tr.m.userData.w as number, tr.m.userData.w as number);
    }
  }

  private decal(x: number, z: number, y: number, size: number, mat: THREE.Material, growSecs: number, life = 90) {
    const d = this.decals[this.decalIdx]; this.decalIdx = (this.decalIdx + 1) % this.decals.length;
    d.m.material = mat; d.m.position.set(x, y + 0.025, z); d.m.rotation.y = Math.random() * Math.PI * 2;
    d.r = size; d.grow = growSecs; d.t = 0; d.life = life;
    d.m.scale.setScalar(growSecs > 0 ? size * 0.1 : size); d.m.visible = true;
    return d;
  }

  /** Bullet hole on a surface (n = surface normal), tinted for the material. */
  hole(x: number, y: number, z: number, nx: number, ny: number, nz: number, size: number, color: number) {
    const i = this.holeIdx; this.holeIdx = (this.holeIdx + 1) % 180;
    M4_Q.setFromUnitVectors(Z_AXIS, TMP.set(nx, ny, nz).normalize());
    M4_Q.multiply(Q2.setFromAxisAngle(Z_AXIS, Math.random() * Math.PI * 2));
    M4.compose(TMP2.set(x + nx * 0.012, y + ny * 0.012, z + nz * 0.012), M4_Q, TMP3.setScalar(size * rnd(0.85, 1.2)));
    this.holes.setMatrixAt(i, M4);
    this.holes.setColorAt(i, COL.setHex(color));
    this.holes.instanceMatrix.needsUpdate = true;
    if (this.holes.instanceColor) this.holes.instanceColor.needsUpdate = true;
    this.holes.count = Math.max(this.holes.count, i + 1);
    this.holeT[i] = 75;   // seconds it stays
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

  /** Generic small hit (crashes, rims on the road, NPC bullets): dust = concrete puff, else metal sparks. */
  impact(x: number, y: number, z: number, dust = true) {
    if (dust) this.hit(x, y, z, 0, 1, 0, 0, -1, 0, 'concrete', 0.8, false);
    else this.hit(x, y, z, 0, 1, 0, 0, -1, 0, 'metal', 0.8, false);
  }

  /**
   * A bullet striking a surface at (x, y, z): n = surface normal, d = bullet direction, power ~1 for a rifle round
   * (pellets ~0.45, sniper ~2). Effects come off the real collision point: a cone around the bounce direction.
   */
  hit(x: number, y: number, z: number, nx: number, ny: number, nz: number, dx: number, dy: number, dz: number, mat: Surface, power = 1, mark = true) {
    // bounce direction r = d - 2(d.n)n, the spray cone between it and the normal
    const dn = dx * nx + dy * ny + dz * nz;
    let rx = dx - 2 * dn * nx, ry = dy - 2 * dn * ny, rz = dz - 2 * dn * nz;
    const cx = (rx + nx) * 0.5, cy = (ry + ny) * 0.5, cz = (rz + nz) * 0.5, cl = Math.hypot(cx, cy, cz) || 1;
    rx = cx / cl; ry = cy / cl; rz = cz / cl;
    const p = Math.sqrt(power);
    const ox = x + nx * 0.03, oy = y + ny * 0.03, oz = z + nz * 0.03;
    const cone = (sp: number, spread: number) => [rx * sp + R(spread) * sp, ry * sp + R(spread) * sp, rz * sp + R(spread) * sp];
    // dust in two parts: a fast, narrow jet of powder blown back out of the hole (small, short-lived, stretched
    // along the cone by its speed + drag), then a faint haze that drifts and thins. Many light puffs, never one ball.
    const puff = (n: number, c0: number, c1: number, a: number, size: number, sp: number, life: number) => {
      const fast = sp > 3;
      for (let i = 0; i < n; i++) {
        const [vx, vy, vz] = cone(sp * rnd(0.35, 1.25), fast ? 0.42 : 0.75);
        this.soft.emit(ox, oy, oz, vx, vy + (fast ? 0.05 : 0.22), vz, { life: life * rnd(0.7, 1.3), size: size * rnd(0.45, 1) * p,
          grow: size * (fast ? 1.6 : 2.6) * p, drag: fast ? 5.5 : 2.6, c0, c1, a: a * rnd(0.6, 1), spin: R(1.2), fadeIn: 0.015, turb: fast ? 0.25 : 0.7 });
      }
    };
    const chips = (n: number, c0: number, c1: number, size: number, sp: number, spread = 0.7) => {
      for (let i = 0; i < n; i++) {
        const [vx, vy, vz] = cone(sp * rnd(0.4, 1.2), spread);
        this.chips.emit(ox, oy, oz, vx, vy + rnd(0.3, 1.5), vz, { life: rnd(0.6, 1.3), size: size * rnd(0.6, 1.5) * (0.8 + 0.2 * p), grav: 9.8, drag: 0.6, c0, c1, a: 1, fadeIn: 0.01 });
      }
    };
    const sparks = (n: number, sp: number, color = 0xfff0c0) => {
      for (let i = 0; i < n; i++) {
        const [vx, vy, vz] = cone(sp * rnd(0.4, 1.3), 0.9);
        this.sparks.emit(ox, oy, oz, vx, vy, vz, rnd(0.15, 0.45), color, rnd(0.012, 0.022));
      }
    };
    const n = (k: number) => Math.max(1, Math.round(k * p));
    // the strike itself: a one-frame pin-point of light on hard surfaces (reads at any distance)
    if (mat === 'concrete' || mat === 'asphalt' || mat === 'metal') this.glow.emit(ox, oy, oz, 0, 0, 0, { life: 0.05, size: 0.22 * p, c0: 0xfff2d0, c1: 0xffa040, a: mat === 'metal' ? 1 : 0.7 });
    switch (mat) {
      case 'concrete':   // pale grey dust blown back out of the hole, stone chips, now and then a spark
        // a fast core jet of powder, then a slower cloud that hangs
        puff(n(9), 0xc4b8a6, 0xa89e90, 0.42, 0.12, 7, 0.45);
        puff(n(4), 0xb4aa9c, 0x9d958a, 0.2, 0.26, 1.3, 2.2);
        chips(n(14), 0x8d8378, 0x5e5751, 0.05, 6);
        if (Math.random() < 0.35) sparks(n(2), 6);
        if (mark) this.hole(x, y, z, nx, ny, nz, 0.17 * p, 0xe8e2d8);
        break;
      case 'asphalt':   // dark grit and tar, a few sparks off the stones in it
        puff(n(7), 0x8a857c, 0x969088, 0.42, 0.11, 6.5, 0.45);
        puff(n(3), 0x7a766e, 0x938e86, 0.2, 0.24, 1.3, 1.8);
        chips(n(11), 0x2b2a28, 0x1a1a19, 0.05, 4.5);
        sparks(n(3), 7);
        if (mark) this.hole(x, y, z, nx, ny, nz, 0.14 * p, 0x9a9894);
        break;
      case 'soil':   // a fountain of dirt straight up, brown dust, bits of grass
        for (let i = 0; i < n(14); i++) {
          const sp = rnd(2, 6);
          this.chips.emit(ox, oy, oz, nx * sp * 0.6 + R(1.2), sp + rnd(0, 2), nz * sp * 0.6 + R(1.2), { life: rnd(0.6, 1.2), size: rnd(0.045, 0.1), grav: 9.8, drag: 0.5, c0: 0x5a4330, c1: 0x3e2e20, a: 1, fadeIn: 0.01 });
        }
        for (let i = 0; i < n(3); i++) this.chips.emit(ox, oy, oz, R(1.5), rnd(2, 4), R(1.5), { life: rnd(0.6, 1), size: rnd(0.03, 0.05), grav: 6, drag: 1.5, c0: 0x5d7a35, a: 1 });
        puff(n(6), 0x8f7a5e, 0xa49276, 0.4, 0.13, 4.5, 0.5);
        puff(n(4), 0x8f7a5e, 0xa49276, 0.22, 0.3, 1.4, 2.2);
        if (mark) this.hole(x, y, z, nx, ny, nz, 0.2 * p, 0x6a543e);
        break;
      case 'metal':   // a shower of bright sparks, a little hot smoke
        sparks(n(11), 9);
        this.glow.emit(ox, oy, oz, 0, 0, 0, { life: 0.04, size: 0.16 * p, c0: 0xfff6d8, c1: 0xffb060 });
        puff(1, 0x9a9894, 0xb0aea8, 0.25, 0.06, 0.8, 0.9);
        if (mark) this.hole(x, y, z, nx, ny, nz, 0.1 * p, 0xe4e8ec);
        break;
      case 'wood':   // pale splinters and fine wood dust
        chips(n(15), 0xd9b483, 0x8a6a45, 0.06, 5, 0.9);
        puff(n(5), 0xcbb594, 0xb8a385, 0.35, 0.1, 5, 0.4);
        puff(n(2), 0xcbb594, 0xb8a385, 0.16, 0.22, 1.2, 1.4);
        if (mark) this.hole(x, y, z, nx, ny, nz, 0.15 * p, 0xe0bf90);
        break;
      case 'glass':
        this.glass(x, y, z, 0.5 * p);
        break;
      case 'tyre':   // a puff of black rubber dust
        puff(n(3), 0x2a2a2a, 0x555555, 0.5, 0.18, 1.5, 1);
        chips(n(5), 0x111111, 0x111111, 0.04, 3);
        break;
    }
  }

  /** Shattering car glass: a spray of small bright shards falling. */
  glass(x: number, y: number, z: number, amount = 1) {
    for (let i = 0; i < 26 * amount; i++) this.glow.emit(x + R(0.3), y + R(0.15), z + R(0.3), R(2.2), Math.random() * 1.8, R(2.2), { life: rnd(0.4, 0.9), size: rnd(0.02, 0.05), grav: 9.8, c0: 0xeaf8ff, c1: 0x7f9aa8 });
  }

  /** Smoke column (burning / damaged vehicles, rocket trails). */
  smoke(x: number, y: number, z: number, dark = true, fire = false) {
    // rises fast and leans with the breeze, so it forms a thinning column instead of a black ball
    this.soft.emit(x + R(0.35), y, z + R(0.35), 0.7 + R(0.3), rnd(2.2, 3.4), 0.35 + R(0.3),
      { life: rnd(2.6, 3.6), size: rnd(0.6, 0.9), grow: 2.3, drag: 0.35, c0: dark ? 0x3f3c39 : 0x8a8783, c1: dark ? 0x8e8a86 : 0xb8b5b0, a: 0.3, spin: R(0.6), fadeIn: 0.15, turb: 0.4 });
    if (fire) this.glow.emit(x + R(0.4), y, z + R(0.4), R(0.3), rnd(1.5, 3), R(0.3), { life: rnd(0.35, 0.6), size: rnd(0.6, 1.0), grow: -0.9, c0: 0xffc060, c1: 0xa01800 });
  }

  /** Tyre smoke: low, white, wide, drifting slowly. */
  tyreSmoke(x: number, y: number, z: number, vx: number, vz: number) {
    this.soft.emit(x + R(0.15), y, z + R(0.15), vx * 0.15 + R(0.4), rnd(0.2, 0.6), vz * 0.15 + R(0.4),
      { life: rnd(1.6, 2.4), size: rnd(0.5, 0.8), grow: 2.2, drag: 1.4, c0: 0xe6e4e0, c1: 0xc8c6c2, a: 0.3, spin: R(0.8), fadeIn: 0.15, turb: 0.5 });
  }

  /** Dust and bits of turf thrown up by tyres on grass / dirt. */
  dust(x: number, y: number, z: number, vx: number, vz: number) {
    this.soft.emit(x + R(0.2), y, z + R(0.2), vx * 0.1 + R(0.5), rnd(0.3, 0.9), vz * 0.1 + R(0.5),
      { life: rnd(1.0, 1.8), size: rnd(0.4, 0.7), grow: 1.8, drag: 1.6, c0: 0x9a8466, c1: 0xb8a586, a: 0.28, spin: R(0.8), fadeIn: 0.1, turb: 0.4 });
  }

  explosion(x: number, y: number, z: number, size = 1) {
    // fireball: fast at first, then held back by the air
    for (let i = 0; i < 60 * size; i++) {
      const sp = 3 + Math.random() * 9 * size;
      const th = Math.random() * Math.PI * 2, ph = Math.random() * Math.PI * 0.5;
      this.glow.emit(x, y + 0.6, z, Math.cos(th) * Math.cos(ph) * sp, Math.sin(ph) * sp, Math.sin(th) * Math.cos(ph) * sp,
        { life: 0.45 + Math.random() * 0.45, size: 1.3 + Math.random() * 1.5 * size, grow: 1.4, drag: 3.2, c0: 0xffe9a0, c1: 0xc02a00 });
    }
    // burning fragments as streaks, and dark debris
    for (let i = 0; i < 46 * size; i++) this.sparks.emit(x, y + 1, z, R(16), 4 + Math.random() * 12, R(16), rnd(0.6, 1.4), 0xffd080, 0.025);
    for (let i = 0; i < 30 * size; i++) this.chips.emit(x, y + 0.5, z, R(10), 3 + Math.random() * 9, R(10), { life: rnd(1, 2), size: rnd(0.04, 0.1), grav: 9.8, drag: 0.3, c0: 0x2a2622, c1: 0x15120f, a: 1 });
    // a ring of dust blown out along the ground
    for (let i = 0; i < 22 * size; i++) {
      const a = (i / (22 * size)) * Math.PI * 2, sp = rnd(7, 12) * size;
      this.soft.emit(x + Math.cos(a), 0.4, z + Math.sin(a), Math.cos(a) * sp, rnd(0.3, 1.2), Math.sin(a) * sp,
        { life: rnd(2, 3.2), size: rnd(0.7, 1.2), grow: 1.8, drag: 2.4, c0: 0xa89a84, c1: 0xbdb3a2, a: 0.35, spin: R(0.5), fadeIn: 0.03, turb: 0.6 });
    }
    // the black cloud that rolls up and drifts off
    for (let i = 0; i < 26 * size; i++) {
      this.soft.emit(x + R(2), y + 1 + Math.random() * 2, z + R(2), R(3), 2 + Math.random() * 3, R(3),
        { life: 3.5 + Math.random() * 2.5, size: 2.2 + Math.random() * 2, grow: 2.6, drag: 1.2, c0: 0x3a3632, c1: 0x8a8580, a: 0.5, spin: R(0.5), fadeIn: 0.05, turb: 0.8 });
    }
    this.decal(x, z, 0, 3.5 * size, this.scorch, 0, 120);   // scorch mark
    this.flash(x, y + 2, z, 220 * size, 0.45);
    this.shake = Math.max(this.shake, 0.6 * size);
  }
  private scorch = new THREE.MeshStandardMaterial({ color: 0x0c0a08, roughness: 1, transparent: true, opacity: 0.75, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8 });

  private specks = 0;
  update(dt: number) {
    this.glow.update(dt); this.soft.update(dt, undefined, this.movers); this.chips.update(dt); this.sparks.update(dt);
    this.specks = 0;
    this.drops.update(dt, (x, z) => {   // droplets that land leave small specks (a few per frame)
      if (this.specks++ < 3) this.decal(x, z, 0, rnd(0.12, 0.3), this.splatMats[Math.floor(Math.random() * 4)], 0, 60);
    });
    for (const f of this.flashes) f.step(dt);
    this.stepTracers(dt);
    if (this.lightT > 0) {
      if (this.lightFresh) this.lightFresh = false; else this.lightT -= dt;
      // bright at once, falls off over the last part
      this.light.intensity = this.lightT > 0 ? this.lightMax * Math.min(1, (this.lightT / this.lightDur) * 2.5) : 0;
    }
    for (const d of this.decals) {
      if (!d.m.visible) continue;
      d.t += dt;
      if (d.grow > 0 && d.t < d.grow) d.m.scale.setScalar(d.r * (0.15 + 0.85 * Math.sqrt(d.t / d.grow)));
      if (d.t > d.life) d.m.visible = false;
    }
    // old bullet holes go (scaled to nothing)
    let changed = false;
    for (let i = 0; i < this.holes.count; i++) {
      if (this.holeT[i] <= 0) continue;
      this.holeT[i] -= dt;
      if (this.holeT[i] <= 0) { this.holes.setMatrixAt(i, ZERO_M); changed = true; }
    }
    if (changed) this.holes.instanceMatrix.needsUpdate = true;
    this.shake = Math.max(0, this.shake - dt * 1.5);
  }
}

const X_AXIS = new THREE.Vector3(1, 0, 0), Z_AXIS = new THREE.Vector3(0, 0, 1);
const TMP = new THREE.Vector3(), TMP2 = new THREE.Vector3(), TMP3 = new THREE.Vector3();
const M4 = new THREE.Matrix4(), M4_Q = new THREE.Quaternion(), Q2 = new THREE.Quaternion(), COL = new THREE.Color();
const ZERO_M = new THREE.Matrix4().makeScale(0, 0, 0);

/** Smooth camera-shake noise (sum of sines, -1..1): shakes that roll rather than jitter every frame. */
export function shakeNoise(t: number, seed: number) {
  return (Math.sin(t * 31.7 + seed * 12.9) * 0.5 + Math.sin(t * 57.3 + seed * 4.1) * 0.3 + Math.sin(t * 93.1 + seed * 7.7) * 0.2);
}

/**
 * Where a bullet really meets the surface you can SEE. Walls are hit-tested against their collision outlines,
 * which can sit a little off the visible face (stone cladding a hand's width in front, a shop wall set back behind
 * its colonnade), so holes and dust would start inside the stone or float in mid-air. This renders the scene once
 * into a single pixel along the bullet's line (an orthographic depth view a couple of centimetres wide, from just
 * before the traced point to a little past it, effects / the shooter hidden) and reads the distance back
 * asynchronously (no stall): the impact then appears at the true face, about when the tracer gets there.
 * Results are kept per 0.75 m cell of the wall and direction, so a burst at one spot renders once.
 */
export class SurfaceProbe {
  private rt = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: true });
  private cam = new THREE.OrthographicCamera(-0.012, 0.012, 0.012, -0.012, 0, 1);
  private mat = new THREE.MeshDepthMaterial({ depthPacking: THREE.BasicDepthPacking });
  private cache = new Map<string, number>();
  private inFlight = 0;
  private col = new THREE.Color();
  constructor(private renderer: THREE.WebGLRenderer, private scene: THREE.Scene, private hidden: () => THREE.Object3D[]) {
    this.mat.side = THREE.DoubleSide;
  }
  /** Draws everything once through the depth material (no culling, 1 pixel) so all its shader versions (plain,
   *  skinned, instanced) are made during loading, not on the first bullet. */
  warm() {
    const r = this.renderer, sc = this.scene, cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const culled: THREE.Object3D[] = [];
    sc.traverse((o) => { if (o.frustumCulled) { o.frustumCulled = false; culled.push(o); } });
    const ov = sc.overrideMaterial, bg = sc.background, prevRT = r.getRenderTarget(), auto = r.shadowMap.autoUpdate;
    sc.overrideMaterial = this.mat; sc.background = null; r.shadowMap.autoUpdate = false;
    try { r.setRenderTarget(this.rt); r.render(sc, cam); }
    finally {
      r.setRenderTarget(prevRT); sc.overrideMaterial = ov; sc.background = bg; r.shadowMap.autoUpdate = auto;
      for (const o of culled) o.frustumCulled = true;
    }
  }
  private key(x: number, y: number, z: number, dx: number, dz: number) {
    return `${Math.round(x / 0.75)},${Math.round(y / 0.75)},${Math.round(z / 0.75)},${Math.round(Math.atan2(dz, dx) / (Math.PI / 4))}`;
  }
  /** Calls `done(dist)` with the distance along the ray (o, d) to the visible surface near `dist` (or `dist` itself
   *  if nothing is drawn there / it cannot tell): at once when known, else a frame or two later. */
  find(o: THREE.Vector3, d: THREE.Vector3, dist: number, done: (dist: number) => void) {
    const px = o.x + d.x * dist, py = o.y + d.y * dist, pz = o.z + d.z * dist, k = this.key(px, py, pz, d.x, d.z);
    const known = this.cache.get(k);
    if (known !== undefined) { done(dist + known); return; }
    if (this.inFlight >= 3) { done(dist); return; }   // a hail of new spots at once: the outline is near enough
    const start = Math.max(0.25, dist - 1.6), len = dist + 2.4 - start;
    const cam = this.cam, r = this.renderer, sc = this.scene;
    cam.position.set(o.x + d.x * start, o.y + d.y * start, o.z + d.z * start);
    cam.up.set(0, 1, 0); if (Math.abs(d.y) > 0.98) cam.up.set(1, 0, 0);
    cam.lookAt(cam.position.x + d.x, cam.position.y + d.y, cam.position.z + d.z);
    cam.near = 0; cam.far = len; cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    // draw: depth only, no sky, no shadow pass, nothing of ours in the way
    const hide = this.hidden().filter((h) => h.visible); for (const h of hide) h.visible = false;
    const bg = sc.background, ov = sc.overrideMaterial, prevRT = r.getRenderTarget(), auto = r.shadowMap.autoUpdate, need = r.shadowMap.needsUpdate;
    r.getClearColor(this.col); const ca = r.getClearAlpha();
    sc.background = null; sc.overrideMaterial = this.mat; r.shadowMap.autoUpdate = false; r.shadowMap.needsUpdate = false;
    r.setClearColor(0x000000, 0);
    try { r.setRenderTarget(this.rt); r.clear(); r.render(sc, cam); }
    finally {
      r.setRenderTarget(prevRT); r.setClearColor(this.col, ca);
      sc.background = bg; sc.overrideMaterial = ov; r.shadowMap.autoUpdate = auto; r.shadowMap.needsUpdate = need;
      for (const h of hide) h.visible = true;
    }
    const buf = new Uint8Array(4);
    this.inFlight++;
    let settled = false;
    const finish = (v: number) => { if (settled) return; settled = true; this.inFlight = Math.max(0, this.inFlight - 1); if (this.cache.size > 600) this.cache.clear(); this.cache.set(k, v - dist); done(v); };
    setTimeout(() => finish(dist), 160);   // never wait long for the graphics chip
    r.readRenderTargetPixelsAsync(this.rt, 0, 0, 1, 1, buf).then(() => {
      // nothing drawn (alpha 0): keep the outline; else depth (linear, orthographic) -> distance along the ray
      finish(buf[3] === 0 ? dist : start + (1 - buf[0] / 255) * len);
    }).catch(() => finish(dist));
  }
}
