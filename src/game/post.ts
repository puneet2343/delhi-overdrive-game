/* The frame after the 3D scene is drawn: anti-aliasing, ambient occlusion, bloom, colour grade, vignette and (for
   cinematic shots only) depth of field; plus live reflections of the city on cars and glass.

   Cost first: every effect is its own switch (graphics settings) and costs nothing when off. With all of them off the
   scene is drawn straight to the screen, exactly as before.

   Pipeline when any effect is on:
     scene -> sceneRT (half-float HDR, MSAA when chosen, depth texture)
           -> [AO: depth-only, half or full resolution, normals rebuilt from depth (no second scene pass), blurred]
           -> [bloom: three.js UnrealBloomPass, added onto sceneRT]
           -> final pass (AO, depth of field, ACES tone mapping, grade, vignette, sRGB) -> screen, or -> ldrRT
           -> [FXAA / SMAA] -> screen */

import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/examples/jsm/postprocessing/SMAAPass.js';
import { FXAAShader } from 'three/examples/jsm/shaders/FXAAShader.js';
import type { AA } from './gfx';

export interface PostConfig {
  aa: AA;
  ao: 0 | 1 | 2;
  post: 0 | 1 | 2;
  /** cinematic depth of field (intro and menu shots only) */
  dof: boolean;
  /** the graphics card can render to half-float targets */
  hdr: boolean;
  maxSamples: number;
}

const VERT = /* glsl */`
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

/** view-space position from the depth texture (perspective camera) */
const DEPTH_PARS = /* glsl */`
  uniform sampler2D tDepth;
  uniform mat4 projInv;
  vec3 viewPos(vec2 uv) {
    float d = texture2D(tDepth, uv).x;
    vec4 p = projInv * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
    return p.xyz / p.w;
  }`;

const AO_FRAG = /* glsl */`
  ${DEPTH_PARS}
  uniform vec2 texel;      // 1 / AO target size
  uniform float radius;    // metres
  uniform float projScale; // proj[1][1] * 0.5: metres at 1 m -> share of the screen height
  uniform float aspect;
  uniform float intensity;
  varying vec2 vUv;
  float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
  void main() {
    float d = texture2D(tDepth, vUv).x;
    if (d >= 0.99999) { gl_FragColor = vec4(1.0); return; }
    vec3 p = viewPos(vUv);
    // normal from the neighbour on each axis whose depth is closest (no smearing across edges)
    vec3 pl = viewPos(vUv - vec2(texel.x, 0.0)), pr = viewPos(vUv + vec2(texel.x, 0.0));
    vec3 pd = viewPos(vUv - vec2(0.0, texel.y)), pu = viewPos(vUv + vec2(0.0, texel.y));
    vec3 dx = abs(pr.z - p.z) < abs(p.z - pl.z) ? pr - p : p - pl;
    vec3 dy = abs(pu.z - p.z) < abs(p.z - pd.z) ? pu - p : p - pd;
    vec3 n = normalize(cross(dx, dy));
    float dist = -p.z;
    float rs = radius * projScale / dist;                 // radius as a share of screen height
    rs = min(rs, 0.12);
    float a0 = ign(gl_FragCoord.xy) * 6.2831853;
    float occ = 0.0;
    const int N = 12;
    for (int i = 0; i < N; i++) {
      float fi = float(i);
      float r = sqrt((fi + 0.5) / float(N));
      float a = a0 + fi * 2.39996323;
      vec2 off = vec2(cos(a) / aspect, sin(a)) * r * rs;
      vec3 s = viewPos(vUv + off);
      vec3 v = s - p;
      float l = length(v);
      float w = 1.0 - smoothstep(radius * 0.6, radius * 1.6, l);   // far samples (another object behind) don't count
      occ += max(0.0, dot(n, v / max(l, 1e-4)) - 0.08) * w;
    }
    occ /= float(N);
    float fade = 1.0 - smoothstep(70.0, 150.0, dist);   // nothing in the haze
    float ao = clamp(1.0 - occ * intensity * fade * 1.6, 0.0, 1.0);
    gl_FragColor = vec4(ao, ao, ao, 1.0);
  }`;

/** 4x4 depth-aware blur (AO noise is per 4x4 tile at most) */
const AO_BLUR_FRAG = /* glsl */`
  uniform sampler2D tAO;
  ${DEPTH_PARS}
  uniform vec2 texel;
  varying vec2 vUv;
  void main() {
    float z0 = viewPos(vUv).z;
    float sum = 0.0, wsum = 0.0;
    for (int x = -2; x < 2; x++) for (int y = -2; y < 2; y++) {
      vec2 uv = vUv + (vec2(float(x), float(y)) + 0.5) * texel;
      float z = viewPos(uv).z;
      float w = 1.0 / (0.02 + abs(z - z0) / max(1.0, -z0 * 0.05));
      sum += texture2D(tAO, uv).r * w; wsum += w;
    }
    gl_FragColor = vec4(vec3(sum / wsum), 1.0);
  }`;

/** separable 9-tap gaussian (depth of field background) */
const BLUR_FRAG = /* glsl */`
  uniform sampler2D tSrc;
  uniform vec2 dir;
  varying vec2 vUv;
  void main() {
    vec3 c = texture2D(tSrc, vUv).rgb * 0.2270270270;
    c += texture2D(tSrc, vUv + dir * 1.3846153846).rgb * 0.3162162162;
    c += texture2D(tSrc, vUv - dir * 1.3846153846).rgb * 0.3162162162;
    c += texture2D(tSrc, vUv + dir * 3.2307692308).rgb * 0.0702702703;
    c += texture2D(tSrc, vUv - dir * 3.2307692308).rgb * 0.0702702703;
    gl_FragColor = vec4(c, 1.0);
  }`;

const RAW_VERT = /* glsl */`
  precision highp float;
  uniform mat4 modelViewMatrix;
  uniform mat4 projectionMatrix;
  attribute vec3 position;
  attribute vec2 uv;
  varying vec2 vUv;
  void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

/* raw shader (like three's OutputPass): the tone-mapping and colour-space functions come from the includes only */
const FINAL_FRAG = /* glsl */`
  precision highp float;
  uniform sampler2D tScene;
  uniform sampler2D tAO;
  uniform sampler2D tBlur;
  ${DEPTH_PARS}
  uniform float saturation, contrast, vignette, aoMix;
  uniform float focus, aperture, dofMix;
  uniform float grain, time;
  varying vec2 vUv;
  #include <tonemapping_pars_fragment>
  #include <colorspace_pars_fragment>
  void main() {
    vec3 c = texture2D(tScene, vUv).rgb;
    #ifdef USE_AO
      c *= mix(1.0, texture2D(tAO, vUv).r, aoMix);
    #endif
    #ifdef USE_DOF
      float z = -viewPos(vUv).z;
      float coc = clamp(abs(z - focus) / max(z, 0.001) * aperture, 0.0, 1.0);
      if (texture2D(tDepth, vUv).x >= 0.99999) coc = 1.0;
      c = mix(c, texture2D(tBlur, vUv).rgb, coc * dofMix);
    #endif
    #ifdef TONE
      c = ACESFilmicToneMapping(c);
    #endif
    #ifdef GRADE
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, saturation);
      c = (c - 0.5) * contrast + 0.5;
      c = clamp(c, 0.0, 1.0);
    #endif
    vec4 o = sRGBTransferOETF(vec4(c, 1.0));
    #ifdef GRADE
      vec2 q = vUv - 0.5;
      o.rgb *= 1.0 - vignette * smoothstep(0.32, 0.95, dot(q, q) * 2.6);
      float g = fract(sin(dot(vUv * 1000.0 + time, vec2(12.9898, 78.233))) * 43758.5453);
      o.rgb += (g - 0.5) * grain;
    #endif
    gl_FragColor = o;
  }`;

export class PostFX {
  cfg: PostConfig = { aa: 'off', ao: 0, post: 0, dof: false, hdr: true, maxSamples: 4 };
  /** depth of field (set each frame by the cinematic director): focus distance in metres, strength 0..1 */
  focus = 10; aperture = 0.9; dofMix = 0;
  private w = 1; private h = 1;
  private sceneRT: THREE.WebGLRenderTarget | null = null;
  private ldrRT: THREE.WebGLRenderTarget | null = null;
  private aoRT: THREE.WebGLRenderTarget | null = null;
  private aoBlurRT: THREE.WebGLRenderTarget | null = null;
  private blurA: THREE.WebGLRenderTarget | null = null;
  private blurB: THREE.WebGLRenderTarget | null = null;
  private bloom: UnrealBloomPass | null = null;
  private smaa: SMAAPass | null = null;
  private quad = new FullScreenQuad();
  private aoMat: THREE.ShaderMaterial;
  private aoBlurMat: THREE.ShaderMaterial;
  private blurMat: THREE.ShaderMaterial;
  private finalMat: THREE.RawShaderMaterial;
  private fxaaMat: THREE.ShaderMaterial;
  private projInv = new THREE.Matrix4();
  private t = 0;

  constructor(private renderer: THREE.WebGLRenderer) {
    const depthU = () => ({ tDepth: { value: null as THREE.Texture | null }, projInv: { value: this.projInv } });
    this.aoMat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: AO_FRAG, depthTest: false, depthWrite: false,
      uniforms: { ...depthU(), texel: { value: new THREE.Vector2() }, radius: { value: 0.9 }, projScale: { value: 1 }, aspect: { value: 1 }, intensity: { value: 1 } } });
    this.aoBlurMat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: AO_BLUR_FRAG, depthTest: false, depthWrite: false,
      uniforms: { ...depthU(), tAO: { value: null }, texel: { value: new THREE.Vector2() } } });
    this.blurMat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: BLUR_FRAG, depthTest: false, depthWrite: false,
      uniforms: { tSrc: { value: null }, dir: { value: new THREE.Vector2() } } });
    this.finalMat = new THREE.RawShaderMaterial({ vertexShader: RAW_VERT, fragmentShader: FINAL_FRAG, depthTest: false, depthWrite: false,
      uniforms: { ...depthU(), tScene: { value: null }, tAO: { value: null }, tBlur: { value: null }, toneMappingExposure: { value: 1 },
        saturation: { value: 1.12 }, contrast: { value: 1.05 }, vignette: { value: 0.22 }, aoMix: { value: 1 },
        focus: { value: 10 }, aperture: { value: 0.9 }, dofMix: { value: 0 }, grain: { value: 0.012 }, time: { value: 0 } } });
    this.fxaaMat = new THREE.ShaderMaterial({ ...FXAAShader, uniforms: THREE.UniformsUtils.clone(FXAAShader.uniforms), depthTest: false, depthWrite: false });
  }

  /** where the scene itself is drawn (shaders are prepared for this target: tone mapping differs on screen) */
  target() { return this.active ? this.sceneRT : null; }

  /** true when a frame goes through the pipeline; false = scene straight to the screen */
  get active() { const c = this.cfg; return c.aa !== 'off' || c.ao > 0 || c.post > 0 || c.dof; }

  configure(cfg: PostConfig) {
    const old = this.cfg;
    this.cfg = { ...cfg };
    const samples = cfg.aa === 'msaa' ? Math.min(4, cfg.maxSamples) : 0;
    if (!this.active) { this.freeTargets(); return; }
    if (!this.sceneRT || this.sceneRT.samples !== samples || old.hdr !== cfg.hdr) {
      this.sceneRT?.depthTexture?.dispose(); this.sceneRT?.dispose();
      const dt = new THREE.DepthTexture(this.w, this.h);
      dt.type = THREE.UnsignedIntType;
      this.sceneRT = new THREE.WebGLRenderTarget(this.w, this.h, { type: cfg.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType, samples, depthTexture: dt, depthBuffer: true });
    }
    const needLdr = cfg.aa === 'fxaa' || cfg.aa === 'smaa';
    if (needLdr && !this.ldrRT) this.ldrRT = new THREE.WebGLRenderTarget(this.w, this.h, { type: THREE.UnsignedByteType });
    if (!needLdr && this.ldrRT) { this.ldrRT.dispose(); this.ldrRT = null; }
    if (cfg.aa === 'smaa' && !this.smaa) this.smaa = new SMAAPass(this.w, this.h);
    if (cfg.aa !== 'smaa' && this.smaa) { this.smaa.dispose(); this.smaa = null; }
    if (cfg.ao && (!this.aoRT || old.ao !== cfg.ao)) { this.aoRT?.dispose(); this.aoBlurRT?.dispose(); this.aoRT = this.aoBlurRT = null; }
    if (cfg.ao && !this.aoRT) {
      const k = cfg.ao === 2 ? 1 : 0.5, w = Math.max(1, Math.round(this.w * k)), h = Math.max(1, Math.round(this.h * k));
      this.aoRT = new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType, depthBuffer: false });
      this.aoBlurRT = new THREE.WebGLRenderTarget(w, h, { type: THREE.UnsignedByteType, depthBuffer: false });
    }
    if (!cfg.ao && this.aoRT) { this.aoRT.dispose(); this.aoBlurRT?.dispose(); this.aoRT = this.aoBlurRT = null; }
    if (cfg.post === 2 && !this.bloom) {
      // threshold well above the sky and sunlit walls (they reach ~1-2 in linear HDR): only sun glints on chrome and glass,
      // lamps, fire and lights at night glow. A low threshold washes the whole afternoon city out in white haze.
      this.bloom = new UnrealBloomPass(new THREE.Vector2(this.w, this.h), 0.16, 0.35, 3.2);
      this.bloom.renderToScreen = false;
    }
    if (cfg.post !== 2 && this.bloom) { this.bloom.dispose(); this.bloom = null; }
    if (cfg.dof && !this.blurA) {
      const w = Math.max(1, this.w >> 2), h = Math.max(1, this.h >> 2);
      this.blurA = new THREE.WebGLRenderTarget(w, h, { type: cfg.hdr ? THREE.HalfFloatType : THREE.UnsignedByteType, depthBuffer: false });
      this.blurB = this.blurA.clone();
    }
    if (!cfg.dof && this.blurA) { this.blurA.dispose(); this.blurB?.dispose(); this.blurA = this.blurB = null; }
    const defs: Record<string, string> = {};
    if (cfg.ao) defs.USE_AO = '';
    if (cfg.dof) defs.USE_DOF = '';
    if (cfg.post > 0) defs.GRADE = '';
    if (cfg.hdr) defs.TONE = '';
    const key = Object.keys(defs).join();
    if (key !== Object.keys(this.finalMat.defines ?? {}).join()) { this.finalMat.defines = defs; this.finalMat.needsUpdate = true; }
    this.setSize(this.w, this.h, true);
  }

  /** drawing-buffer size in pixels (after the pixel ratio) */
  setSize(w: number, h: number, force = false) {
    if (!force && w === this.w && h === this.h) return;
    this.w = w; this.h = h;
    this.sceneRT?.setSize(w, h);
    this.ldrRT?.setSize(w, h);
    if (this.aoRT) { const k = this.cfg.ao === 2 ? 1 : 0.5; this.aoRT.setSize(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))); this.aoBlurRT!.setSize(this.aoRT.width, this.aoRT.height); }
    this.blurA?.setSize(Math.max(1, w >> 2), Math.max(1, h >> 2)); this.blurB?.setSize(Math.max(1, w >> 2), Math.max(1, h >> 2));
    this.bloom?.setSize(w, h);
    this.smaa?.setSize(w, h);
    this.fxaaMat.uniforms.resolution.value.set(1 / w, 1 / h);
  }

  render(scene: THREE.Scene, camera: THREE.PerspectiveCamera, dt: number) {
    const r = this.renderer;
    if (!this.active || !this.sceneRT) { r.setRenderTarget(null); r.render(scene, camera); return; }
    const size = r.getDrawingBufferSize(new THREE.Vector2());
    this.setSize(size.x, size.y);
    this.t += dt;
    this.projInv.copy(camera.projectionMatrixInverse);
    const depth = this.sceneRT.depthTexture;
    // 1. the scene, in HDR
    r.setRenderTarget(this.sceneRT);
    r.render(scene, camera);
    // 2. ambient occlusion
    if (this.cfg.ao && this.aoRT && this.aoBlurRT) {
      const u = this.aoMat.uniforms;
      u.tDepth.value = depth; u.texel.value.set(1 / this.aoRT.width, 1 / this.aoRT.height);
      u.projScale.value = camera.projectionMatrix.elements[5] * 0.5; u.aspect.value = camera.aspect;
      this.quad.material = this.aoMat; r.setRenderTarget(this.aoRT); this.quad.render(r);
      const b = this.aoBlurMat.uniforms;
      b.tDepth.value = depth; b.tAO.value = this.aoRT.texture; b.texel.value.set(1 / this.aoRT.width, 1 / this.aoRT.height);
      this.quad.material = this.aoBlurMat; r.setRenderTarget(this.aoBlurRT); this.quad.render(r);
    }
    // 3. bloom (added onto the scene target)
    if (this.bloom) this.bloom.render(r, this.sceneRT, this.sceneRT, dt, false);
    // 4. depth-of-field blur source: quarter size, two blur passes
    if (this.cfg.dof && this.blurA && this.blurB) {
      const m = this.blurMat.uniforms;
      m.tSrc.value = this.sceneRT.texture; m.dir.value.set(1 / this.blurA.width, 0);
      this.quad.material = this.blurMat; r.setRenderTarget(this.blurA); this.quad.render(r);
      m.tSrc.value = this.blurA.texture; m.dir.value.set(0, 1 / this.blurA.height);
      r.setRenderTarget(this.blurB); this.quad.render(r);
      m.tSrc.value = this.blurB.texture; m.dir.value.set(2 / this.blurA.width, 0);
      r.setRenderTarget(this.blurA); this.quad.render(r);
      m.tSrc.value = this.blurA.texture; m.dir.value.set(0, 2 / this.blurA.height);
      r.setRenderTarget(this.blurB); this.quad.render(r);
    }
    // 5. final: AO, depth of field, tone mapping, grade, vignette, sRGB
    const f = this.finalMat.uniforms;
    f.tScene.value = this.sceneRT.texture; f.tDepth.value = depth; f.tAO.value = this.aoBlurRT?.texture ?? null; f.tBlur.value = this.blurB?.texture ?? null;
    f.toneMappingExposure.value = r.toneMappingExposure;
    f.focus.value = this.focus; f.aperture.value = this.aperture; f.dofMix.value = this.dofMix;
    f.time.value = this.t % 100;
    f.vignette.value = this.cfg.dof ? 0.34 : 0.22;
    this.quad.material = this.finalMat;
    const out = this.ldrRT;
    r.setRenderTarget(out); this.quad.render(r);
    // 6. edge smoothing on the finished picture
    if (out && this.cfg.aa === 'smaa' && this.smaa) { this.smaa.renderToScreen = true; this.smaa.render(r, null as unknown as THREE.WebGLRenderTarget, out, 0, false); }
    else if (out) { this.fxaaMat.uniforms.tDiffuse.value = out.texture; this.quad.material = this.fxaaMat; r.setRenderTarget(null); this.quad.render(r); }
  }

  private freeTargets() {
    this.sceneRT?.depthTexture?.dispose(); this.sceneRT?.dispose(); this.sceneRT = null;
    this.ldrRT?.dispose(); this.ldrRT = null;
    this.aoRT?.dispose(); this.aoBlurRT?.dispose(); this.aoRT = this.aoBlurRT = null;
    this.blurA?.dispose(); this.blurB?.dispose(); this.blurA = this.blurB = null;
    this.bloom?.dispose(); this.bloom = null;
    this.smaa?.dispose(); this.smaa = null;
  }
  dispose() {
    this.freeTargets();
    for (const m of [this.aoMat, this.aoBlurMat, this.blurMat, this.finalMat, this.fxaaMat]) m.dispose();
    this.quad.dispose();
  }
}

/* ---------------------------------------------------------------- live reflections */

/** A reflection probe that follows the player: a small cube map of the real street around it, re-drawn one face per
 *  frame (or every other frame), turned into a prefiltered environment map when all six faces are new, and used by
 *  car paint, chrome and glass. Everything else keeps the sky's environment. */
export class LiveReflections {
  private rt: THREE.WebGLCubeRenderTarget;
  private cube: THREE.CubeCamera;
  private pm: THREE.PMREMGenerator;
  private env: THREE.WebGLRenderTarget | null = null;
  private face = 0; private skip = 0;
  /** materials pointed at this probe (so they can be given back to the sky when switched off) */
  private mats = new Set<THREE.MeshStandardMaterial>();
  constructor(private renderer: THREE.WebGLRenderer, size: number, private everyOther: boolean) {
    this.rt = new THREE.WebGLCubeRenderTarget(size, { type: THREE.HalfFloatType, generateMipmaps: false });
    this.cube = new THREE.CubeCamera(0.5, 420, this.rt);
    this.pm = new THREE.PMREMGenerator(renderer);
  }
  get texture() { return this.env?.texture ?? null; }
  /** draw the next face; hide: objects not to see in the mirror (the player's own car and body) */
  update(scene: THREE.Scene, x: number, y: number, z: number, hide: THREE.Object3D[]) {
    if (this.everyOther && (this.skip ^= 1)) return;
    const r = this.renderer;
    if (this.cube.coordinateSystem !== r.coordinateSystem) { this.cube.coordinateSystem = r.coordinateSystem; this.cube.updateCoordinateSystem(); }
    if (this.face === 0) { this.cube.position.set(x, y, z); this.cube.updateMatrixWorld(true); }
    const vis = hide.map((o) => o.visible);
    hide.forEach((o) => { o.visible = false; });
    const prevTarget = r.getRenderTarget(), auto = r.shadowMap.autoUpdate;
    r.shadowMap.autoUpdate = false;   // last frame's shadows are fine for a mirror
    r.setRenderTarget(this.rt, this.face);
    r.render(scene, this.cube.children[this.face] as THREE.Camera);
    r.shadowMap.autoUpdate = auto;
    r.setRenderTarget(prevTarget);
    hide.forEach((o, i) => { o.visible = vis[i]; });
    if (++this.face === 6) {
      this.face = 0;
      this.env = this.pm.fromCubemap(this.rt.texture, this.env);
      for (const m of this.mats) if (m.envMap !== this.env.texture) m.envMap = this.env.texture;
    }
  }
  /** point shiny materials (paint, chrome, glass) under these objects at the probe */
  adopt(root: THREE.Object3D) {
    const tex = this.texture;
    if (!tex) return;
    root.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | THREE.MeshStandardMaterial[] | undefined;
      if (!m) return;
      for (const mat of Array.isArray(m) ? m : [m]) {
        if (!mat.isMeshStandardMaterial || this.mats.has(mat) || mat.envMap) continue;
        if (mat.metalness < 0.45 && mat.roughness > 0.32 && !(mat.transparent && mat.roughness < 0.35)) continue;
        mat.envMap = tex; this.mats.add(mat);
      }
    });
  }
  dispose() {
    for (const m of this.mats) m.envMap = null;
    this.mats.clear();
    this.rt.dispose(); this.env?.dispose(); this.pm.dispose();
  }
}
