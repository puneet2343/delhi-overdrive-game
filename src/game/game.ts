import * as THREE from 'three';
import { loadAssets } from './materials';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { loadVehicleModels, loadHumanModels, forceVariant, forceModel, vehicleSamples, humanNames, humanModel, findArms, armIK, ArmRig, resetRig, orientHand, curlFingers, aimTorso, prepareDressMasks } from './models';
import { Effects, shakeNoise } from './fx';
import { SkidMarks } from './skids';
import { Arsenal, loadGuns, npcGun, WEAPONS, WeaponId, ORDER, CAT, HANDLING, WHEEL_CATS } from './weapons';
import { StreetProps } from './props';
import { loadTree, NearTrees } from './trees';
import { buildPlaceBoard, GiantFlag } from './signs';
import { World, MapData, RoadData } from './world';
import type { EstateData } from './parliament';
import { axisPoint, AXIS_ANGLE } from './landmarks';
import { Vehicle, VType, vehicleFxSamples, dentWork } from './vehicles';
import { Duties } from './duty';
import { Assembly } from './assembly';
import { Convoy } from './convoy';
import { Precinct } from './precinct';
import { Parachute } from './parachute';
import { Human, Ped, prepareFarBodies } from './people';
import { Cabin, cabin, frontWays, wayClear, wayWorld, approachPoint, outward, makeSitter, lookLike, rideExit, type Way, type Ride } from './carseat';
import { Traffic, Police } from './traffic';
import { Input } from './input';
import { Sound } from './audio';
import { angleDiff, clamp, cumulative, sampleAt, SHADOW_ONLY_LAYER, updateVisibleMatrices } from './util';
import { FramePacer } from './quality';
import { type Graphics, presetSettings, PRESET_ORDER, type PresetName } from './gfx';
import { PostFX, LiveReflections } from './post';
import { Director } from './cinematic';
import { LoadProgress, nextFrame } from './progress';
import { applyTextureQuality } from './texq';
import { type SaveData, writeSave } from './save';
import { stat } from './stats';

/** half-size of the box round the player that gets sun shadows, metres (graphics setting "Shadow distance") */
let SHADOW_R = 48;
/** sun shadow map size per "Shadow resolution" level (0 = no sun shadows) */
const SHADOW_SIZES = [0, 1024, 2048, 4096];
/** "View distance" levels: camera far plane, fog start / end, how far small things are drawn (x their own distance) */
const VIEW = [
  { far: 1300, fog0: 320, fog1: 1350, cull: 0.75 },
  { far: 1700, fog0: 380, fog1: 1750, cull: 0.9 },
  { far: 2100, fog0: 420, fog1: 2300, cull: 1.05 },
  { far: 2600, fog0: 460, fog1: 2600, cull: 1.25 },
];
/** "Level of detail" levels: cars' quarter-detail and simple versions out to near / far, people drawn out to ped */
const LODS = [
  { near: 40, far: 120, ped: 60 },
  { near: 55, far: 160, ped: 80 },
  { near: 65, far: 190, ped: 100 },
  { near: 85, far: 240, ped: 130 },
];

interface Player { human: Human; x: number; z: number; y: number; h: number; vehicle: Vehicle | null; speed: number }

const $ = (id: string) => document.getElementById(id);

/** Afternoon look (Delhi, ~2:30 pm): high white sun, clear blue sky with a little haze at the horizon. */
/** Over-the-shoulder camera while aiming, per weapon: distance, distance when zoomed, pivot height, shoulder offset,
 *  pitch. Handguns sit close; rifles a little further back; the minigun / RPG / throws wide so the big gun and the
 *  arc stay in view and nothing covers the crosshair. */
const AIM_CAM: Record<string, { dist: number; zoom: number; h: number; side: number; pitch: number }> = {
  pistol: { dist: 2.6, zoom: 2.2, h: 1.66, side: 0.74, pitch: 0.05 },
  uzi: { dist: 2.6, zoom: 2.2, h: 1.66, side: 0.76, pitch: 0.05 },
  shotgun: { dist: 2.85, zoom: 2.35, h: 1.68, side: 0.84, pitch: 0.05 },
  ak: { dist: 2.9, zoom: 2.4, h: 1.68, side: 0.86, pitch: 0.05 },
  m416: { dist: 2.9, zoom: 2.4, h: 1.68, side: 0.86, pitch: 0.05 },
  sniper: { dist: 2.9, zoom: 2.4, h: 1.68, side: 0.86, pitch: 0.05 },
  minigun: { dist: 3.7, zoom: 3.2, h: 1.8, side: 1.0, pitch: 0.08 },
  rpg: { dist: 3.4, zoom: 2.9, h: 1.76, side: 1.02, pitch: 0.06 },
  grenade: { dist: 3.5, zoom: 3.1, h: 1.9, side: 0.82, pitch: 0.15 },
  sticky: { dist: 3.5, zoom: 3.1, h: 1.9, side: 0.82, pitch: 0.15 },
};
const DAYLIGHT = { fog: 0xcdd9e6, hemiSky: 0xbcd3f2, hemiGround: 0x76705e, hemi: 0.5, env: 0.85, bg: 1.0, sun: 0xfff3e0, sunI: 3.1 };

/** Weapon wheel stat bars (0..1): damage, fire rate, range, accuracy. */
const WSTATS: Record<string, number[]> = {
  fists: [0.12, 0.5, 0.02, 1], pistol: [0.42, 0.38, 0.36, 0.62], uzi: [0.3, 0.86, 0.26, 0.34], ak: [0.58, 0.7, 0.66, 0.45],
  m416: [0.52, 0.78, 0.74, 0.7], shotgun: [0.88, 0.2, 0.18, 0.25], sniper: [1, 0.16, 1, 0.96], minigun: [0.52, 1, 0.56, 0.3],
  rpg: [1, 0.08, 0.7, 0.55], grenade: [0.95, 0.1, 0.24, 0.42], sticky: [1, 0.1, 0.24, 0.5],
};

export class Game {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(62, 1, 0.5, 2600);
  sun = new THREE.DirectionalLight(0xfff3e0, 3.1);
  /** where the sun is from the player: south-south-west, 38° up (Delhi, early afternoon) */
  private sunOff = (() => { const az = Math.atan2(0.82, -0.57), el = 38 * Math.PI / 180, D = 230; return new THREE.Vector3(Math.cos(el) * Math.cos(az) * D, Math.sin(el) * D, Math.cos(el) * Math.sin(az) * D); })();
  private skyBg: THREE.Texture | null = null;
  private hemi: THREE.HemisphereLight | null = null;
  private headSpots: THREE.SpotLight[] = [];
  private night = false;
  /** doors to shut a moment after getting in / out */
  private doorTimers: { v: Vehicle; t: number; door?: string }[] = [];
  /** the door the player got in by (shut behind them) */
  private entryDoor = 'driver';
  /** Getting in / out of a vehicle (walk to the door, open it, pull the driver out, climb in, shut it; or the reverse). */
  boarding: { v: Vehicle; phase: 'walk' | 'open' | 'pull' | 'in' | 'out'; t: number; via: { x: number; z: number }[]; fx: number; fz: number; fy: number; fh: number; door?: string; ix?: number; iz?: number } | null = null;
  /** Getting in / out of a car with a cabin (carseat.ts): walk to the nearest usable front door, it opens, the driver
   *  is pulled out if there is one, step into the opening, sit and swing in (passenger side: then slide across to the
   *  wheel); out: the reverse, then a step clear and the door shuts. */
  private cab: { v: Vehicle; way: Way; phase: 'walk' | 'open' | 'jack' | 'step' | 'ride' | 'clear'; t: number; shuffle: boolean; ride?: Ride; jackDone?: boolean } | null = null;
  /** the player is the seated figure of a ride right now (the walking body is hidden) */
  private cabHide = false;
  /** everyone getting in and out of cars, and the passengers sitting in them */
  cabin = new Cabin();
  /** E pressed while moving: brake to a stop, then get out */
  private exitWanted = false;
  heli: Vehicle | null = null;
  world!: World;
  traffic!: Traffic;
  police!: Police;
  input: Input;
  sound = new Sound();
  peds: Ped[] = [];
  duties!: Duties;
  player!: Player;
  private camTarget = new THREE.Vector3();
  private camInit = false;
  private pixelRatio = 1;
  private maxPixelRatio = 1;
  /** graphics settings (gfx.ts; set from the menus) and the frame pacer working inside their limits */
  gfx: Graphics = presetSettings('medium');
  private pacer = new FramePacer();
  /** after-effects (AA, AO, bloom, grade, depth of field) and live reflections (post.ts) */
  post: PostFX;
  private refl: LiveReflections | null = null;
  private reflAdoptT = 0;
  /** people are drawn out to this distance (graphics "Level of detail") */
  private pedDraw = 100;
  /** frame-rate limit: time the last frame was drawn */
  private lastDrawn = 0;
  /** cinematic cameras for the menu and the character introduction */
  director!: Director;
  /** seconds played (saved for Continue) and the autosave clock */
  played = 0; private saveT = 15;
  /** the WebGL context is lost (see the listeners in the constructor); nothing is drawn until it is back */
  contextLost = false;
  mobile: boolean;
  running = false;
  paused = false;
  t = 0;
  camYaw = 0; camPitch = 0.22; camIdle = 0; camMode = 0;
  private lookX = 0; private lookY = 0;
  private raf = 0;
  private last = 0;
  private hudT = 0;
  private bannerUntil = 0;
  private bustedT = -1;
  private mm: CanvasRenderingContext2D | null = null;
  fps = 0;
  effects!: Effects;
  skids!: SkidMarks;
  props!: StreetProps;
  flag!: GiantFlag;
  arsenal!: Arsenal;
  nearTrees!: NearTrees;
  playerHp = 100;
  private lastHurtT = -99;
  private arms: ArmRig | null = null;
  private aimK = 0;      // 0 = gun lowered, 1 = aimed (GTA: right mouse, or just fired)
  private holdK = 0;     // arms on the gun at all
  private lastShotT = -9;
  /** weapon handling: 0..1 sprint carry, step phase, turn lag, aim-trace distance, breathing drift (see updateWeapons) */
  private gunSprint = 0; private gunPhase = 0; private gunLag = 0; private prevAimYaw = 0;
  /** last hand targets (tests check the real hands reach them) */
  dbgPose: { rh: THREE.Vector3; lh: THREE.Vector3; lw: number } | null = null;
  private aimTraceT = -9; private aimDist = 60; private aimDistT = 60;
  private reach = { r: 0.55, l: 0.55 }; private reachFor: ArmRig | null = null; private swayAmp = 0; private swayY0 = 0; private swayP0 = 0;
  private xhairT = 0;
  private kickAcc = 0;
  aiming = false;
  private downT = -1;
  private camRay = new THREE.Ray();
  private ui: Record<string, HTMLElement> = {};
  private lastRaw = 0;
  private spawn = axisPoint(-300, 0);

  gpu = '';
  lowGpu = false;
  softwareGpu = false;
  private fpsEl: HTMLDivElement | null = null;
  showFps = typeof location !== 'undefined' && /[?&]fps/.test(location.search);

  constructor(public canvas: HTMLCanvasElement, gfx?: Graphics, private caps: { hdr: boolean; maxSamples: number } = { hdr: true, maxSamples: 4 }) {
    this.mobile = matchMedia('(pointer: coarse)').matches || Math.min(innerWidth, innerHeight) < 600;
    // which GPU? (integrated chips get lighter settings; software rendering = hardware acceleration off)
    try {
      const gl = document.createElement('canvas').getContext('webgl2') as WebGL2RenderingContext | null;
      const ext = gl?.getExtension('WEBGL_debug_renderer_info');
      this.gpu = String((ext && gl?.getParameter(ext.UNMASKED_RENDERER_WEBGL)) || gl?.getParameter(gl.RENDERER) || '');
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
    } catch { /* ignore */ }
    this.softwareGpu = /swiftshader|llvmpipe|software|basic render/i.test(this.gpu);
    this.lowGpu = this.mobile || this.softwareGpu || /intel|uhd|iris|hd graphics|mali|adreno|powervr|apple gpu/i.test(this.gpu);
    // edge smoothing is done by the after-effects (FXAA / SMAA / MSAA, graphics settings), not by the canvas
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    // no synchronous getProgramInfoLog after every shader link in production (it stalls the warm-up for seconds)
    this.renderer.debug.checkShaderErrors = process.env.NODE_ENV !== 'production' || /[?&]shaderdebug\b/.test(location.search);
    this.gfx = gfx ?? presetSettings(this.mobile ? 'low' : this.lowGpu ? 'medium' : 'high');
    SHADOW_R = this.gfx.shadowDist;
    this.maxPixelRatio = clamp(devicePixelRatio * this.gfx.renderScale, 0.35, 2.5);
    this.pixelRatio = this.maxPixelRatio;
    this.post = new PostFX(this.renderer);
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;   // the sun casts shadows unless "Shadow resolution" is Off (sun.castShadow)
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    // the graphics chip was reset (driver update, sleep, too many tabs): three.js re-uploads models and textures by
    // itself when it comes back; the sky (drawn once into a cube texture) has to be drawn again
    canvas.addEventListener('webglcontextlost', () => { this.contextLost = true; if (this.running && !this.paused) this.setPaused(true); });   // nothing can be seen: hold the game
    canvas.addEventListener('webglcontextrestored', () => {
      this.contextLost = false;
      if (!this.skyBg) return;
      this.buildDaySky();
      if (this.night) this.setNight(true);   // the sky comes back as day; night needs its own setup again
      this.sun.shadow.map?.dispose(); this.sun.shadow.map = null;
    });
    {   // shadow-only stand-ins (SHADOW_ONLY_LAYER) are seen by the shadow pass, never by the main view
      const sm = this.renderer.shadowMap, draw = sm.render.bind(sm);
      sm.render = (lights, scene, camera) => { camera.layers.enable(SHADOW_ONLY_LAYER); draw(lights, scene, camera); camera.layers.disable(SHADOW_ONLY_LAYER); };
    }
    this.input = new Input(canvas);
    this.resize = this.resize.bind(this);
    window.addEventListener('resize', this.resize);
    this.resize();
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  async init(prog: LoadProgress) {
    const onProgress = (msg: string) => { prog.detail = msg; };
    prog.done('engine');
    prog.begin('data', 'Downloading the map of New Delhi');
    const base = (process.env.NEXT_PUBLIC_BASE_PATH || '');
    this.assetBase = base;
    const [map, estate] = await Promise.all([
      fetch(`${base}/map.json`).then((r) => r.json() as Promise<MapData>),
      fetch(`${base}/estate.json`).then((r) => (r.ok ? r.json() as Promise<EstateData> : null)).catch(() => null),
    ]);
    prog.done('data');
    prog.begin('textures', 'Loading textures and materials');
    await loadAssets(base, this.renderer, this.mobile);
    prog.done('textures');
    prog.begin('models', 'Loading characters, vehicles and weapons');
    await Promise.all([loadVehicleModels(base), loadHumanModels(base), loadGuns(base), loadTree(base)]);
    prog.done('models');
    prog.done('audio');   // engine, tyres, sirens, guns: all synthesised live (Web Audio), nothing to download
    prog.begin('world', 'Building Parliament, Connaught Place and the Shivaji Flyover');
    await nextFrame();
    this.setupScene();
    this.world = new World(map, this.scene, { trees: this.lowGpu ? 9000 : 15000, estate });
    prog.set('world', 0.6);
    await nextFrame();
    Vehicle.world = this.world;
    this.camera.far = this.lowGpu ? 1600 : 2100; this.camera.updateProjectionMatrix();
    this.traffic = new Traffic(this.world, this.scene, this.mobile ? 28 : 44);
    this.traffic.hiddenAt = (x, z) => this.hiddenAt(x, z);
    this.traffic.claimed = (v) => this.peds.some((p) => !p.dead && p.task?.v === v);
    this.police = new Police(this.world, this.traffic);
    this.setupPlayer();
    this.effects = new Effects(this.scene);
    this.skids = new SkidMarks(this.scene);
    this.props = new StreetProps(this.world, this.start0.x, this.start0.z, this.mobile ? 900 : this.lowGpu ? 1600 : 2600);
    this.scene.add(this.props.group);
    this.nearTrees = new NearTrees(this.world.treeGrid, this.world.treeCell, this.mobile ? 50 : this.lowGpu ? 90 : 200, this.lowGpu ? 120 : 170, SHADOW_R + 10);
    this.scene.add(this.nearTrees.group);
    this.flag = new GiantFlag(this.world, -952, -2210);   // Central Park, Connaught Place
    // keep the view from the start to the flag clear (no tree right in front of it)
    this.world.clearTrees(this.start0.x, this.start0.z, this.focus.x, this.focus.z, 9);
    this.world.clearTrees(-952, -2210, -952, -2210, 16);
    this.scene.add(this.flag.group);
    this.arsenal = new Arsenal(this.scene, {
      world: this.world, effects: this.effects, peds: this.peds, vehicles: this.traffic.vehicles, player: this.player, renderer: this.renderer,
      sound: this.sound,
      onShot: (x, z) => this.onShot(x, z),
      onKill: (k, x, z) => this.onKill(k, x, z),
      hurtPlayer: (d, x, z) => this.hurtPlayer(d, x, z),
      hitOccupant: (v, d, head, x, y, z, dx, dz) => this.hitOccupant(v, d, head, x, y, z, dx, dz),
      hear: (x, y, z) => { const o = this.player.vehicle ?? this.player; return { pan: Math.sin(this.relDir(x, y, z).a) * 0.85, dist: Math.hypot(x - o.x, y - (o.y ?? 0), z - o.z) }; },
    });
    this.arms = this.player.human.real ? findArms(this.player.human.real.root) : null;
    this.buildWeaponUi();
    prog.done('world');
    prog.begin('life', 'Bringing in traffic, people and the Parliament at work');
    await nextFrame();
    this.traffic.populate(this.player.x, this.player.z);
    // police pickets, gate guards, errands (people with a job)
    this.duties = new Duties(this);
    this.duties.build(this.player.x, this.player.z, this.world.estate?.vehicleGates ?? []);
    // the Parliament at work: both Houses sitting, security at the doors
    if (this.world.estate) { onProgress('Seating the members…'); this.assembly = new Assembly(this, this.world.estate); this.assembly.build(); this.convoy = new Convoy(this, this.world.estate); this.precinct = new Precinct(this, this.world.estate); this.precinct.build(); }
    const wantedPeds = this.pedTarget;
    for (let i = 0; i < 600 && this.peds.length < wantedPeds; i++) this.addPed(6, i < 300 ? 70 : 160);
    this.mm = (($('minimap') as HTMLCanvasElement | null)?.getContext('2d')) ?? null;
    prog.done('life');
    // prepare every shader now, while the loading text shows (no freeze later when a new car model first drives by)
    prog.begin('shaders', 'Compiling shaders');
    await nextFrame();
    // the chosen graphics settings first: shaders depend on them (shadows, where the scene is drawn)
    this.director = new Director({ world: this.world, vehicles: () => this.traffic.vehicles, player: this.player, focus: this.focus, flag: { x: -952, z: -2210 } });
    this.applyGraphics(this.gfx, true);
    const warm = new THREE.Group();
    vehicleSamples().forEach((o, i) => { o.position.set(this.player.x + (i % 6) * 7, 0, this.player.z + Math.floor(i / 6) * 7); warm.add(o); });
    vehicleFxSamples().forEach((o, i) => { o.position.set(this.player.x + 2 + i, 1, this.player.z - 3); warm.add(o); });
    humanNames().forEach((n, i) => { const h = humanModel(false, n); if (h) { h.root.position.set(this.player.x - 4 - (i % 8), 0, this.player.z + Math.floor(i / 8) * 2); warm.add(h.root); } });
    this.scene.add(warm);
    await prepareFarBodies(warm);
    // hidden things (bullet tracers, blood, lamp glows, far / near car versions, seated drivers) are skipped by the
    // shader preparation: show them all for the warm-up only, or each one stalls the game the first time it appears
    const hidden: THREE.Object3D[] = [];
    this.scene.traverse((o) => { if (!o.visible) { o.visible = true; hidden.push(o); } });
    // real see-through glass ("transmission") makes three.js draw the whole scene a second time every frame:
    // swap it for ordinary tinted glass (looks the same at game distance, about twice the frame rate on laptop chips)
    const fixed = new Set<THREE.Material>();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      for (const mat of (Array.isArray(m.material) ? m.material : [m.material]) as THREE.MeshPhysicalMaterial[]) {
        if (fixed.has(mat) || !mat.isMeshPhysicalMaterial || !(mat.transmission > 0)) continue;
        fixed.add(mat);
        const t = mat.transmission;
        mat.transmission = 0; mat.thickness = 0;
        mat.transparent = true; mat.depthWrite = false;
        mat.opacity = Math.min(mat.opacity, 1 - 0.65 * t);
        mat.roughness = Math.min(mat.roughness, 0.1); mat.metalness = Math.max(mat.metalness, 0.2);
        mat.needsUpdate = true;
      }
    });
    this.renderer.setRenderTarget(this.post.target());
    try { await this.renderer.compileAsync(this.scene, this.camera); } catch { this.renderer.compile(this.scene, this.camera); }
    this.renderer.setRenderTarget(null);
    this.arsenal.warmProbe();   // the bullet-impact depth check draws with its own material: prepare it too
    prog.done('shaders');
    prog.begin('upload', 'Sending textures to the graphics card');
    await applyTextureQuality(this.renderer, this.scene, this.gfx.textures, Infinity);
    // send every texture to the graphics chip now too (else the first close look at a new car stalls a frame)
    const texs = new Set<THREE.Texture>();
    this.scene.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.material) return;
      for (const mat of (Array.isArray(m.material) ? m.material : [m.material]) as unknown as Record<string, unknown>[])
        for (const k in mat) { const t = mat[k] as THREE.Texture | null; if (t && (t as THREE.Texture).isTexture) texs.add(t); }
    });
    { let i = 0; for (const t of texs) { this.renderer.initTexture(t); if (++i % 12 === 0) { prog.set('upload', 0.8 * i / texs.size); await nextFrame(); } } }
    // and every car shape: draw the sample cars once (the loading screen covers the canvas). Shapes only reach the
    // graphics chip the first time they are drawn, which otherwise happens mid-drive (a freeze per new car model)
    {
      const culled: THREE.Object3D[] = [];
      const unCull = (o: THREE.Object3D) => { if (o.frustumCulled) { o.frustumCulled = false; culled.push(o); } };
      warm.traverse(unCull);
      for (const h of hidden) h.traverse(unCull);
      this.renderer.setRenderTarget(this.post.target());
      this.renderer.render(this.scene, this.camera);
      this.renderer.setRenderTarget(null);
      for (const o of culled) o.frustumCulled = true;
    }
    for (const o of hidden) o.visible = false;
    this.scene.remove(warm);
    this.updateCamera(0);
    this.renderFrame(0);
    prog.done('upload');
    onProgress('Ready');
    (window as unknown as { __game: Game; __THREE: typeof THREE }).__game = this;
    (window as unknown as { __THREE: typeof THREE }).__THREE = THREE;
    (window as unknown as { __dbg: unknown }).__dbg = { Vehicle, forceVariant, forceModel };
    // opening doors stop against walls, other vehicles and people (never swing through them)
    Vehicle.doorBlocked = (x, y, z, self) => {
      if (this.world.solidAt(x, z, 0.04)) return true;
      for (const o of this.traffic.vehicles) {
        if (o === self || o.dead || Math.abs(o.x - x) > 4 || Math.abs(o.z - z) > 4) continue;
        const dx = x - o.x, dz = z - o.z, c = Math.cos(o.h), s = Math.sin(o.h);
        const top = o.y + ((o.group.children[0]?.userData.height as number | undefined) ?? 1.5);
        if (Math.abs(dx * c + dz * s) < o.halfL && Math.abs(-dx * s + dz * c) < o.halfW && y < top) return true;
      }
      for (const p of this.peds) if (!p.dead && p !== Vehicle.doorUser && Math.abs(p.x - x) < 0.3 && Math.abs(p.z - z) < 0.3) return true;
      return false;
    };
  }

  private setupScene() {
    // afternoon: a physically based sky rendered once into the background and the reflections
    // (cars and glass pick up the blue sky); no per-frame cost
    this.buildDaySky();
    this.scene.fog = new THREE.Fog(new THREE.Color(DAYLIGHT.fog), 420, this.lowGpu ? 1700 : 2300);
    const hemi = new THREE.HemisphereLight(DAYLIGHT.hemiSky, DAYLIGHT.hemiGround, DAYLIGHT.hemi);
    this.hemi = hemi;
    this.scene.add(hemi);
    // the player's headlamps: two real spot lights (always in the scene so turning them on costs nothing)
    for (let i = 0; i < 2; i++) {
      const L = new THREE.SpotLight(0xfff1d8, 0, 90, 0.42, 0.55, 1.6);
      L.castShadow = false;
      this.scene.add(L, L.target);
      this.headSpots.push(L);
    }
    this.sun.position.copy(this.sunOff);
    this.sun.castShadow = true;
    { const sz = SHADOW_SIZES[this.gfx.shadows] || 1024; this.sun.shadow.mapSize.set(sz, sz); }
    const sc = this.sun.shadow.camera;
    // shadows only in a box round the player (things farther away are drawn without them: much less work)
    sc.left = -SHADOW_R; sc.right = SHADOW_R; sc.top = SHADOW_R; sc.bottom = -SHADOW_R; sc.near = 60; sc.far = 340;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun, this.sun.target);
  }

  /** Where the first view looks: the new Parliament when it is loaded, else Central Park in CP. */
  private get focus() { const z = this.world.estate?.zones[0]; return z ? { x: z.x, z: z.z } : { x: -952, z: -2210 }; }
  /** Start: on the pavement of Raisina Road right outside the new Parliament (or CP's Inner Circle without it),
   *  beside a parked car and an auto. */
  private start0 = { x: 0, z: 0, h: 0 };
  private startH = 0;
  private findStart() {
    const f = this.focus;
    if (this.world.estate) {
      // the Raisina Road point nearest the Parliament, kerb on the Parliament side
      let best: { r: RoadData; s: number; d: number } | null = null;
      for (const r of this.world.map.roads) {
        if (r.n !== 'Raisina Road' || !r.d || r.p.length < 2) continue;
        const cum = cumulative(r.p);
        for (let s = 10; s < cum[cum.length - 1] - 10; s += 4) {
          const p = sampleAt(r.p, cum, s), d = Math.hypot(p.x - f.x, p.z - f.z);
          if (!best || d < best.d) best = { r, s, d };
        }
      }
      if (best) {
        const road = best.r, cum = cumulative(road.p), s0 = best.s, sm = sampleAt(road.p, cum, s0);
        const off = road.w / 2 + 2.2;
        // left kerb is (dz, -dx); use the side facing the Parliament
        const side = (sm.dz * (f.x - sm.x) - sm.dx * (f.z - sm.z)) >= 0 ? 1 : -1;
        const p = road.p.map((q) => [q[0], q[1]] as [number, number]);
        const pp = side > 0 ? p : p.slice().reverse(), cc = cumulative(pp), ss = side > 0 ? s0 : cc[cc.length - 1] - s0;
        const sm2 = sampleAt(pp, cc, ss);
        return { x: sm2.x + sm2.dz * off, z: sm2.z - sm2.dx * off, h: Math.atan2(sm2.dz, sm2.dx), road: { p: pp, w: road.w, cum: cc, s0: ss } };
      }
    }
    const road = this.world.map.roads.find((r) => r.n === 'Inner Circle' && r.p.length > 10)
      ?? this.world.map.roads.find((r) => r.n === 'Connaught Circus');
    if (!road) { const st = axisPoint(-300 + 8, -7); return { x: st.x, z: st.z, h: AXIS_ANGLE, road: null as null | { p: [number, number][]; w: number } }; }
    const cum = cumulative(road.p), s0 = cum[cum.length - 1] * 0.35;
    const sm = sampleAt(road.p, cum, s0);
    // India drives on the left: kerb = left of travel direction (dz, -dx)
    const off = road.w / 2 + 2.2;
    return { x: sm.x + sm.dz * off, z: sm.z - sm.dx * off, h: Math.atan2(sm.dz, sm.dx), road: { p: road.p as [number, number][], w: road.w, cum, s0 } };
  }

  private setupPlayer() {
    const human = new Human('player');
    this.scene.add(human.group);
    const st = this.findStart();
    this.start0 = { x: st.x, z: st.z, h: st.h };
    this.player = { human, x: st.x, z: st.z, y: 0, h: st.h + Math.PI / 2, vehicle: null, speed: 0 };
    this.camYaw = st.h + Math.PI / 2 * 0.6;
    // parked cars along the kerb next to the player
    const r = (st as { road: { p: [number, number][]; w: number; cum: number[]; s0: number } | null }).road;
    const park = (along: number, type: VType) => {
      let x: number, z: number, h: number;
      if (r) {
        // at the kerb, but never into the fence / piers / walls: slide towards the middle of the road until the
        // whole car (5 points along it, 1.1 m wide) is clear
        const sm = sampleAt(r.p, r.cum, r.s0 + along);
        h = Math.atan2(sm.dz, sm.dx);
        const cx = Math.cos(h), cz = Math.sin(h);
        const clear = (px: number, pz: number) => [-2.5, -1.25, 0, 1.25, 2.5].every((t) => !this.world.solidAt(px + cx * t, pz + cz * t, 1.15));
        let off = r.w / 2 - 1.3;
        x = sm.x + sm.dz * off; z = sm.z - sm.dx * off;
        while (off > 1.6 && !clear(x, z)) { off -= 0.25; x = sm.x + sm.dz * off; z = sm.z - sm.dx * off; }
        if (!clear(x, z)) return;   // no room here at all: leave this space empty
      } else { const p = axisPoint(-300 + along, -4.5); x = p.x; z = p.z; h = AXIS_ANGLE; }
      const v = new Vehicle(type);
      v.x = x; v.z = z; v.h = h;
      this.traffic.vehicles.push(v);
      this.scene.add(v.group);
      v.sync(0);
    };
    // big green "Connaught Place" board across the road, facing the player; the camera starts looking at it
    if (r) {
      let sm = sampleAt(r.p, r.cum, r.s0 + 17), off = r.w / 2 + 3.4;
      let bx = sm.x - sm.dz * off, bz = sm.z + sm.dx * off;
      if (this.world.solidAt(bx, bz, 2)) { sm = sampleAt(r.p, r.cum, r.s0 + 22); off = r.w / 2 + 3; bx = sm.x + sm.dz * off; bz = sm.z - sm.dx * off; }
      const fx = st.x - bx, fz = st.z - bz, l = Math.hypot(fx, fz) || 1;
      const atParl = !!this.world.estate;
      this.scene.add(buildPlaceBoard(this.world, { x: bx, z: bz, fx: fx / l, fz: fz / l },
        atParl ? ['SANSAD BHAVAN', 'संसद भवन', 'Parliament House · New Delhi'] : undefined));
      // first view: straight along the pavement (W walks down it, not into the fence), the Lamborghini at the
      // kerb just ahead and the Parliament on the side; turned a touch towards the road, away from the fence
      const f = this.focus, toFlag = Math.atan2(f.z - st.z, f.x - st.x);
      const away = angleDiff(st.h, toFlag) > 0 ? -1 : 1;   // fence side is the Parliament side
      this.camYaw = st.h + away * 0.12;
      this.camPitch = 0.06;
      this.player.h = this.camYaw;
    }
    this.startH = this.player.h;
    // a row along the kerb behind the player, 11 m apart: the Lamborghini (nearest, at the front of the row, open
    // road ahead) drives straight off; the others are a short walk back and each has room to pull out
    forceVariant(0); park(3, 'sport');    // open-roof Lamborghini right beside the player
    forceVariant(1); park(-9, 'car');     // Rolls-Royce
    forceVariant(0); park(-20, 'car');    // Range Rover
    forceVariant(2); park(-31, 'car');    // G-Class
    this.placeHeli(st.x, st.z);
  }

  /** A helicopter on its own pad on the Parliament lawn, near the start. */
  private placeHeli(px: number, pz: number) {
    const est = this.world.estate;
    const fence = est?.fenceLine;
    const inside = (x: number, z: number) => {
      if (!fence) return true;
      let c = false;
      for (let i = 0, j = fence.length - 1; i < fence.length; j = i++) {
        const a = fence[i], b = fence[j];
        if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
      }
      return c;
    };
    let best: { x: number; z: number; d: number } | null = null;
    for (let r = 20; r < 320 && !best; r += 8) {
      for (let a = 0; a < Math.PI * 2; a += 0.12) {
        const x = px + Math.cos(a) * r, z = pz + Math.sin(a) * r;
        if (!inside(x, z) || this.world.solidAt(x, z, 11) || this.world.roadNear(x, z, 9)) continue;
        if (!best || r < best.d) best = { x, z, d: r };
      }
    }
    if (!best) return;
    // the pad: concrete disc, white ring, yellow H
    const cv = document.createElement('canvas'); cv.width = cv.height = 512;
    const g = cv.getContext('2d')!;
    g.fillStyle = '#8c8c86'; g.beginPath(); g.arc(256, 256, 254, 0, Math.PI * 2); g.fill();
    g.strokeStyle = '#f2f2ee'; g.lineWidth = 16; g.beginPath(); g.arc(256, 256, 214, 0, Math.PI * 2); g.stroke();
    g.fillStyle = '#f5c518'; g.fillRect(170, 140, 44, 232); g.fillRect(298, 140, 44, 232); g.fillRect(170, 234, 172, 44);
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
    const pad = new THREE.Mesh(new THREE.CircleGeometry(11, 48), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    pad.rotation.x = -Math.PI / 2; pad.position.set(best.x, 0.1, best.z); pad.receiveShadow = true;
    this.scene.add(pad);
    const v = new Vehicle('heli');
    v.x = best.x; v.z = best.z; v.y = 0.1; v.h = Math.atan2(pz - best.z, px - best.x) + Math.PI / 2;
    v.keep = true;
    this.traffic.vehicles.push(v);
    this.scene.add(v.group);
    v.sync(0);
    this.heli = v;
  }

  private addPed(minD: number, maxD: number, unseen = false) {
    const p = new Ped();
    if (!p.spawn(this.world, this.player.x, this.player.z, minD, maxD, Math.random, unseen ? (x, z) => this.hiddenAt(x, z, 120) : undefined)) return;
    this.peds.push(p);
    this.scene.add(p.human.group);
    p.sync();
  }

  /* Menu background and the character introduction: the live city through cinematic cameras (cinematic.ts) - the
     same world, traffic, people and light as the game. */
  menu = false;
  private menuT = 0;
  /** smoothed cost of one menu frame's simulation (traffic, people), ms: added to the benchmark's render times */
  simMs = 2;
  /** called when the introduction ends (played out or skipped), and when its name card should show / hide */
  onIntroEnd?: () => void;
  onIntroCard?: (show: boolean) => void;
  private cardOn = false;
  private fadeEl: HTMLElement | null = null;
  private setFade(k: number) {
    const el = this.fadeEl ?? (this.fadeEl = $('cinefade'));
    if (el) el.style.opacity = k.toFixed(3);
  }
  /** the player standing on the pavement, breathing (idle animation), for the intro and the menu's hero shot */
  private poseIdlePlayer(dt: number) {
    const pl = this.player;
    if (pl.vehicle) return;
    pl.human.group.visible = true;
    pl.human.group.position.set(pl.x, pl.y, pl.z);
    pl.human.group.rotation.y = -pl.h;
    pl.human.animate(dt, 0);
  }
  /** Start the menu background; intro = play the character introduction first. */
  attract(intro = false) {
    if (this.running) return;
    if (intro) this.director.startIntro(); else this.director.startMenu();
    this.syncPost(true);
    if (this.menu) return;   // the loop is already running: only the shots changed
    this.menu = true;
    document.body.classList.add('menu');
    this.last = performance.now();
    const loop = (now: number) => {
      if (!this.menu) return;
      this.raf = requestAnimationFrame(loop);
      if (this.frameGate(now)) return;
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      const t0 = performance.now();
      this.menuT += dt; this.t += dt;
      const pl = this.player;
      this.traffic.update(dt, pl.x, pl.z, this.peds.filter((p) => !p.dead), this.t);
      this.updatePeds(dt);
      for (const v of this.traffic.vehicles) v.sync(this.t);
      this.poseIdlePlayer(dt);
      this.director.update(dt, this.camera);
      if (this.director.introDone) { this.director.startMenu(); this.onIntroEnd?.(); }
      const card = this.director.mode === 'intro' && this.director.introT > 3.3 && this.director.introT < 7.0;
      if (card !== this.cardOn) { this.cardOn = card; this.onIntroCard?.(card); }
      this.post.focus = this.director.focus; this.post.dofMix = this.director.dof;
      this.setFade(this.director.fade);
      Vehicle.cam.x = this.camera.position.x; Vehicle.cam.z = this.camera.position.z; Human.cam.x = Vehicle.cam.x; Human.cam.z = Vehicle.cam.z;
      this.flag?.update(this.t);
      this.nearTrees?.update(dt, this.camera.position.x, this.camera.position.z);
      this.world.update(this.camera.position.x, this.camera.position.z);
      const texel = (2 * SHADOW_R) / Math.max(1, this.sun.shadow.mapSize.x), sx = Math.round(this.camera.position.x / texel) * texel, sz = Math.round(this.camera.position.z / texel) * texel;
      this.sun.position.set(sx + this.sunOff.x, this.sunOff.y, sz + this.sunOff.z); this.sun.target.position.set(sx, 0, sz);
      this.simMs = this.simMs * 0.95 + (performance.now() - t0) * 0.05;
      this.renderFrame(dt);
    };
    this.raf = requestAnimationFrame(loop);
  }
  /** skip the character introduction (button, Esc, Space, click, controller) */
  skipIntro() {
    if (this.director?.mode !== 'intro') return;
    this.director.startMenu();
    if (this.cardOn) { this.cardOn = false; this.onIntroCard?.(false); }
    this.onIntroEnd?.();
  }

  /** frame-rate limit (graphics settings): true = skip this display refresh */
  private frameGate(now: number) {
    const lim = this.gfx.fpsLimit;
    if (!lim) { this.lastDrawn = now; return false; }
    if (now - this.lastDrawn < 1000 / lim - 1.5) return true;   // a little early is fine (refresh timing jitter)
    this.lastDrawn = now;
    return false;
  }

  /** has a game been played in this page (New Game then resets the city round you) */
  private everStarted = false;
  start(save?: SaveData | null) {
    const fresh = !save;
    if (this.everStarted && fresh) this.newGame();
    if (save) this.applySave(save);
    if (this.menu) {   // fly from the menu view down to the player
      this.menu = false;
      cancelAnimationFrame(this.raf);
      this.director.mode = 'idle';
      this.setFade(0);
      this.post.dofMix = 0;
      this.syncPost(false);
      this.introFrom = this.camera.position.clone();
      this.introLook = save ? new THREE.Vector3(this.player.x, 1.5, this.player.z) : new THREE.Vector3(this.focus.x, 6, this.focus.z);
      this.introT = -1;
    }
    this.everStarted = true;
    stat('game', fresh ? 'New game' : 'Continue');
    document.body.classList.remove('menu');
    this.watchLock();
    this.lockMouse();
    this.sound.start();
    this.sound.ctx?.resume();
    this.setVolume(this.volume);
    if (this.introT < 0) {
      this.introT = 0;
      if (save) this.banner(save.place || 'New Delhi', 4, false, 'Welcome back');
      else if (this.world.estate) this.banner('Sansad Bhavan', 5, false, 'संसद भवन · New Delhi');
      else this.banner('Connaught Place', 5, false, 'कनॉट प्लेस · New Delhi');
    }
    this.running = true;
    this.saveT = 15;
    // keys pressed in the menus (Esc to close a panel, Enter on New Game) must not reach the game's first frame
    this.input.endFrame();
    this.last = performance.now();
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      if (this.frameGate(now)) return;
      const dt = Math.min(0.1, (now - this.last) / 1000);
      this.last = now;
      const realDt = Math.max(1e-3, (now - (this.lastRaw || now)) / 1000) || 0.016; this.lastRaw = now;
      this.fps = this.fps * 0.9 + (1 / realDt) * 0.1;
      if (this.input.hit('pause') && !this.uiLock) this.setPaused(!this.paused);
      if (!this.paused) {
        this.step(dt);
        this.played += dt;
        if ((this.saveT -= dt) <= 0) { this.saveT = 15; this.saveNow(); }
      }
      this.input.endFrame();
    };
    this.raf = requestAnimationFrame(loop);
  }

  /** Back to the main menu (pause menu): progress is saved first, the city keeps living behind the menu. */
  toMenu() {
    if (!this.running) return;
    this.saveNow();
    cancelAnimationFrame(this.raf);
    this.running = false; this.paused = false;
    $('pause')?.classList.add('hidden');
    this.onPause?.(false);
    if (document.pointerLockElement) document.exitPointerLock();
    this.hint('');
    this.sound.ctx?.suspend();
    this.attract(false);
  }

  /** New Game after a game in this page: on foot at the start, full health, no wanted level, day */
  private newGame() {
    const pl = this.player;
    if (pl.vehicle) { pl.vehicle.setDriver(null); pl.vehicle = null; }
    this.police.clear();
    for (const v of [...this.traffic.vehicles]) if (v.type === 'police' && !v.ai) this.traffic.remove(v);
    this.traffic.vehicles = this.traffic.vehicles.filter((v) => !v.dead);
    pl.x = this.start0.x; pl.z = this.start0.z; pl.y = 0; pl.h = this.startH; pl.speed = 0; this.pvx = this.pvz = 0;
    this.camYaw = pl.h;
    this.playerHp = 100; this.weaponLockUntil = 0; this.bustedT = -1; this.downT = -1;
    this.arsenal.select(null, true);
    for (const id of ORDER) this.arsenal.ammo[id] = WEAPONS[id].mag;
    if (this.night) this.setNight(false);
    this.played = 0;
  }

  /** Continue: put the player back where the save says (on foot, beside a wall if the spot is now inside one) */
  private applySave(s: SaveData) {
    const pl = this.player;
    if (pl.vehicle) { pl.vehicle.setDriver(null); pl.vehicle = null; }
    let x = s.x, z = s.z;
    if (this.world.solidAt(x, z, 0.5)) {
      let found = false;
      for (let r = 1; r < 30 && !found; r += 1) for (let a = 0; a < 6.28 && !found; a += 0.4) {
        const tx = s.x + Math.cos(a) * r, tz = s.z + Math.sin(a) * r;
        if (!this.world.solidAt(tx, tz, 0.5)) { x = tx; z = tz; found = true; }
      }
      if (!found) { x = this.start0.x; z = this.start0.z; }
    }
    pl.x = x; pl.z = z; pl.y = this.world.heightAt(x, z, s.y); pl.h = s.h; pl.speed = 0; this.pvx = this.pvz = 0;
    this.camYaw = s.h;
    this.playerHp = clamp(s.hp, 25, 100);
    if (s.night !== this.night) this.setNight(s.night);
    this.camMode = clamp(Math.round(s.camMode) || 0, 0, 2);
    for (const k in s.ammo) if (k in this.arsenal.ammo) this.arsenal.ammo[k as WeaponId] = s.ammo[k];
    if (s.weapon && s.weapon in WEAPONS) this.arsenal.select(s.weapon as WeaponId, true);
    this.played = s.played || 0;
  }
  /** write the Continue save now (only while playing) */
  saveNow() {
    if (!this.running || !this.player) return;
    const pl = this.player, o = pl.vehicle ?? pl;
    writeSave({ v: 1, at: Date.now(), x: o.x, z: o.z, y: pl.vehicle ? pl.vehicle.y : pl.y, h: pl.vehicle ? pl.vehicle.h + Math.PI / 2 : pl.h,
      hp: Math.round(this.playerHp), night: this.night, camMode: this.camMode, weapon: this.arsenal.current,
      ammo: { ...this.arsenal.ammo }, place: ($('place')?.textContent ?? '').trim(), played: Math.round(this.played) });
  }

  /** GTA-style mouse look: the cursor is captured so moving the mouse always turns the camera / aims. */
  lockMouse() {
    if (this.input.touchMode || document.pointerLockElement === this.canvas) return;
    try { const r = this.canvas.requestPointerLock?.() as unknown; (r as Promise<void> | undefined)?.catch?.(() => {}); } catch { /* not allowed now: drag-to-look still works */ }
  }
  private lockWatch = false;
  private watchLock() {
    if (this.lockWatch) return;
    this.lockWatch = true;
    // Esc releases the mouse (the browser eats that key press) -> open the pause menu like a PC game
    document.addEventListener('pointerlockchange', () => {
      if (document.pointerLockElement !== this.canvas && this.running && !this.paused && !this.menu) this.setPaused(true);
    });
  }

  /* ------------------------------------------------------------ graphics settings (gfx.ts) */

  /** the after-effects for this moment: the player's settings, plus depth of field behind the menus when the
   *  after-effects are on anyway (it never switches them on just for the menu: that would prepare shaders twice) */
  private syncPost(menu: boolean) {
    const g = this.gfx;
    const base = { aa: g.aa, ao: g.ao, post: g.post, dof: false, hdr: this.caps.hdr, maxSamples: this.caps.maxSamples };
    this.post.configure(base);
    if (menu && this.post.active) this.post.configure({ ...base, dof: true });
  }

  /** Apply every graphics setting to the running renderer. bench: a benchmark pass (no texture or crowd changes). */
  applyGraphics(g: Graphics, first = false, bench = false) {
    const old = this.gfx;
    this.gfx = { ...g };
    // render resolution
    this.maxPixelRatio = clamp(devicePixelRatio * g.renderScale, 0.35, 2.5);
    this.pixelRatio = this.maxPixelRatio; this.renderer.setPixelRatio(this.pixelRatio); this.resize();
    this.pacer.reset();
    // sun shadows: map size and how far they reach
    const size = SHADOW_SIZES[g.shadows];
    this.sun.castShadow = g.shadows > 0;
    if (size && this.sun.shadow.mapSize.x !== size) {
      this.sun.shadow.map?.dispose(); this.sun.shadow.map = null;   // remade at the new size on the next frame
      this.sun.shadow.mapSize.set(size, size);
    }
    SHADOW_R = g.shadowDist;
    const sc = this.sun.shadow.camera;
    sc.left = -SHADOW_R; sc.right = SHADOW_R; sc.top = SHADOW_R; sc.bottom = -SHADOW_R; sc.updateProjectionMatrix();
    // view distance, level of detail
    const V = VIEW[g.viewDist] ?? VIEW[2];
    this.camera.far = V.far; this.camera.updateProjectionMatrix();
    const fog = this.scene.fog as THREE.Fog | null;
    if (fog) { fog.near = V.fog0; fog.far = V.fog1; }
    this.applyDistant(0);
    this.pedDraw = (LODS[g.lod] ?? LODS[2]).ped;
    // after-effects
    this.syncPost(this.menu);
    // live reflections (Ultra): a probe that follows you
    if (g.reflections === 2 && !this.refl) this.refl = new LiveReflections(this.renderer, 512, g.preset !== 'ultra');
    if (g.reflections !== 2 && this.refl) { this.refl.dispose(); this.refl = null; }
    if (bench) return;
    // how busy the city is; particles
    if (this.traffic) this.traffic.target = clamp(Math.round((this.mobile ? 28 : 44) * g.trafficDensity), 10, 60);
    Effects.quality = clamp(g.effects, 0.3, 1);
    // textures (spread over frames; at load time this runs before the upload stage instead)
    if (!first && (old.textures !== g.textures)) void applyTextureQuality(this.renderer, this.scene, g.textures);
  }
  /** far detail: the settings' own distances, or (pacer step 1) a little shorter. Near things never change. */
  private applyDistant(step: number) {
    const V = VIEW[this.gfx.viewDist] ?? VIEW[2], L = LODS[this.gfx.lod] ?? LODS[2], k = step ? 0.85 : 1;
    if (this.world) this.world.cullScale = V.cull * k;
    Vehicle.LOD_NEAR = Math.max(Vehicle.LOD_FULL + 15, L.near * k); Vehicle.LOD_FAR = L.far * k;
  }

  /**
   * A short benchmark on the real city: each profile in turn is drawn from three views (the street by the player,
   * an aerial of the Parliament, along the road towards Connaught Place), every frame timed to the end of the
   * graphics card's work (a one-pixel read waits for it). Frame cost = slowest tenth of those frames + the menu's own
   * simulation time. Takes ~4-8 s. The settings are put back afterwards.
   */
  async benchmark(onStep?: (f: number, label: string) => void) {
    const keep = { ...this.gfx }, wasMenu = this.menu;
    if (wasMenu) { this.menu = false; cancelAnimationFrame(this.raf); }
    const gl = this.renderer.getContext(), px = new Uint8Array(4);
    const pl = this.player, f = this.focus;
    const fx = Math.cos(pl.h), fz = Math.sin(pl.h);
    const views: [number, number, number, number, number, number][] = [
      [pl.x - fx * 5, 2.2, pl.z - fz * 5, pl.x + fx * 40, 1.5, pl.z + fz * 40],
      [f.x + 170, 70, f.z + 130, f.x, 8, f.z],
      [pl.x, 1.7, pl.z, -952, 20, -2210],
    ];
    const cam0 = { p: this.camera.position.clone(), q: this.camera.quaternion.clone(), fov: this.camera.fov };
    this.camera.fov = 60; this.camera.updateProjectionMatrix();
    const out = {} as Record<PresetName, { ms: number; p90: number; fps: number }>;
    const WARM = 4, N = 7;
    let step = 0;
    const total = PRESET_ORDER.length * views.length * (WARM + N);
    for (const name of PRESET_ORDER) {
      this.applyGraphics({ ...presetSettings(name), textures: keep.textures }, false, true);
      const times: number[] = [];
      for (const v of views) {
        this.camera.position.set(v[0], v[1], v[2]); this.camera.lookAt(v[3], v[4], v[5]); this.camera.updateMatrixWorld();
        Vehicle.cam.x = v[0]; Vehicle.cam.z = v[2]; Human.cam.x = v[0]; Human.cam.z = v[2];
        this.world.update(v[0], v[2]);
        for (let i = 0; i < WARM + N; i++) {
          const t0 = performance.now();
          this.renderFrame(0);
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
          const ms = performance.now() - t0;
          if (i >= WARM) times.push(ms);
          onStep?.(++step / total, name);
          if (i % 2) await nextFrame();
        }
      }
      times.sort((a, b) => a - b);
      const med = times[times.length >> 1], p90 = times[Math.floor(times.length * 0.9)];
      out[name] = { ms: med, p90, fps: 1000 / (p90 + this.simMs) };
    }
    let rec: PresetName = 'low';
    for (const n of ['medium', 'high', 'ultra'] as PresetName[]) if (out[n].fps >= (n === 'ultra' ? 72 : 58)) rec = n;
    if (this.mobile && rec !== 'low') rec = 'medium';
    if (this.softwareGpu) rec = 'low';
    this.camera.position.copy(cam0.p); this.camera.quaternion.copy(cam0.q); this.camera.fov = cam0.fov; this.camera.updateProjectionMatrix();
    this.applyGraphics(keep, false, true);
    if (wasMenu) { this.menu = false; this.attract(false); }
    return { results: out, simMs: this.simMs, recommended: rec };
  }

  /** master volume 0..1 (settings); 0.8 = the game's own mix */
  private volume = 0.8;
  setVolume(v: number) {
    this.volume = v;
    if (this.sound.master && !this.sound.muted) this.sound.master.gain.value = 0.625 * v;
  }
  /** a settings / controls panel is open over the pause menu: Esc goes back in the panel, not to the game */
  uiLock = false;
  /** the pause menu opened or closed (the page shows its own menu) */
  onPause?: (paused: boolean) => void;
  setPaused(p: boolean) {
    this.paused = p;
    if (!p) this.lockMouse(); else if (document.pointerLockElement) document.exitPointerLock();
    $('pause')?.classList.toggle('hidden', !p);
    if (p) this.hint('');   // refreshed on the first frame after Resume
    if (p) this.saveNow();
    if (p) this.sound.ctx?.suspend(); else this.sound.ctx?.resume();
    this.onPause?.(p);
  }

  /* ------------------------------------------------------------ frame */

  /* ------------------------------------------------------------ weapon wheel */
  /** T or Tab: hold it, point with the mouse, let go = take that weapon. Eight groups round a glass ring (pistols,
   *  SMGs, rifles, shotguns, snipers, heavy, explosives, melee); scroll / Q switch inside a group. A quick tap keeps
   *  the wheel open: click, or T again. Phone: WEAPON opens it, tap a group (twice for one with two weapons, or the
   *  arrows). Controller: hold LB, point with a stick, let go; RB / d-pad switch inside a group. The world runs
   *  slow while it is open. */
  wheelOn = false;
  private assetBase = '';
  private wheelCat = 0; private wheelVar: number[] = WHEEL_CATS.map(() => 0);
  private wheelHoldT = 0; private wheelSticky = false; private wheelKey = 'T';
  private wheelTapped = -2; private wheelCycle = 0; private fireBlock = false; private wheelDrawn = '';
  private wheelHl = 0; private wheelHideT: ReturnType<typeof setTimeout> | null = null;
  private padPrev: boolean[] = [];
  private wheelItem(c: number) { const it = WHEEL_CATS[c].items; return it[this.wheelVar[c] % it.length]; }
  private wheelFind(id: WeaponId | null): [number, number] {
    for (let c = 0; c < WHEEL_CATS.length; c++) { const i = WHEEL_CATS[c].items.indexOf(id); if (i >= 0) return [c, i]; }
    return [WHEEL_CATS.length - 1, 0];
  }
  private gamepad() {
    const gps = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : [];
    for (const g of gps) if (g && g.connected) return g;
    return null;
  }
  private updateWheel(dt: number) {
    const inp = this.input, ars = this.arsenal, pl = this.player;
    if (!ars) return;
    const N = WHEEL_CATS.length;
    const can = !pl.vehicle && this.downT < 0 && this.bustedT < 0 && !this.chute && !this.boarding && !this.cab && this.running && !this.menu && !this.paused;
    const gp = this.gamepad();
    const padDown = (i: number) => !!gp?.buttons[i]?.pressed;
    const padTap = (i: number) => padDown(i) && !this.padPrev[i];
    const padPress = padTap(4);
    const press = inp.tapped('t') || inp.tapped('tab') || inp.tapped('btn:wpn') || padPress;
    const held = inp.keys.has('t') || inp.keys.has('tab') || padDown(4);
    const done = () => { this.padPrev = gp ? gp.buttons.map((b) => b.pressed) : []; };
    if (!this.wheelOn) {
      if (!press || !can) return done();
      if (this.t < this.weaponLockUntil) {
        const s = Math.ceil(this.weaponLockUntil - this.t);
        this.toast(`Weapons back in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
        return done();
      }
      this.wheelOn = true; this.wheelSticky = !held; this.wheelHoldT = 0; this.wheelTapped = -2; this.wheelCycle = 0; this.wheelDrawn = '';
      this.wheelKey = padPress ? 'LB' : inp.tapped('tab') ? 'TAB' : 'T';
      inp.wheelOpen = true; inp.wheelX = inp.wheelY = 0;
      const [c, i] = this.wheelFind(ars.target);
      this.wheelCat = c; this.wheelVar[c] = i;
      const el = this.ui.wwheel;
      if (el) {
        if (this.wheelHideT) { clearTimeout(this.wheelHideT); this.wheelHideT = null; }
        el.classList.remove('hidden', 'out');
        el.classList.toggle('touch', inp.touchMode);
        el.classList.add('opening'); void el.offsetWidth; el.classList.remove('opening');   // restart the open transition
        // the highlight starts on the weapon in your hands (no swing in from somewhere else)
        this.wheelHl = c * (360 / N);
        (el.querySelector('.hl') as SVGGElement | null)?.style.setProperty('transition', 'none');
      }
      document.body.classList.add('wheel');
    } else {
      if (!can) { this.closeWheel(undefined); return done(); }
      if (!this.wheelSticky) {
        this.wheelHoldT += dt;
        // let go quickly = it stays open for a click; held and let go = take what is pointed at
        if (!held) { if (this.wheelHoldT < 0.25) this.wheelSticky = true; else { this.closeWheel(this.wheelItem(this.wheelCat)); return done(); } }
      } else if (press) { this.closeWheel(this.wheelItem(this.wheelCat)); return done(); }
    }
    // pointing: a mouse flick (pointer locked), a stick, or a finger / free cursor (DOM events, see buildWeaponUi)
    const L = Math.hypot(inp.wheelX, inp.wheelY);
    if (L > 28) {
      const a = Math.atan2(inp.wheelY, inp.wheelX) + Math.PI / 2;
      this.wheelCat = ((Math.round(a / (Math.PI * 2 / N)) % N) + N) % N;
      if (L > 120) { inp.wheelX *= 120 / L; inp.wheelY *= 120 / L; }
    }
    if (gp) {
      const sx = Math.abs(gp.axes[2] ?? 0) + Math.abs(gp.axes[3] ?? 0) > Math.abs(gp.axes[0] ?? 0) + Math.abs(gp.axes[1] ?? 0) ? 2 : 0;
      const ax = gp.axes[sx] ?? 0, ay = gp.axes[sx + 1] ?? 0;
      if (Math.hypot(ax, ay) > 0.55) this.wheelCat = ((Math.round((Math.atan2(ay, ax) + Math.PI / 2) / (Math.PI * 2 / N)) % N) + N) % N;
    }
    // inside a group: scroll / Q, controller RB or d-pad left / right, the arrows on a phone
    const items = WHEEL_CATS[this.wheelCat].items;
    let cyc = this.wheelCycle + (inp.wheel ? Math.sign(inp.wheel) : 0) + (inp.tapped('q') ? 1 : 0) + (padTap(5) || padTap(15) ? 1 : 0) - (padTap(14) ? 1 : 0);
    this.wheelCycle = 0;
    if (cyc && items.length > 1) { cyc = Math.sign(cyc); this.wheelVar[this.wheelCat] = (this.wheelVar[this.wheelCat] + cyc + items.length) % items.length; }
    inp.wheelX = inp.wheelX * 0.9; inp.wheelY = inp.wheelY * 0.9;   // the pointer settles back a little: a new flick reads cleanly
    if (this.wheelTapped === -1) { this.closeWheel(undefined); return done(); }   // tapped outside: no change
    if (this.wheelTapped >= 0) {
      const c = this.wheelTapped; this.wheelTapped = -2;
      // a phone tap on a group with two weapons first shows it (pick with the arrows or tap it again)
      if (inp.touchMode && c !== this.wheelCat && WHEEL_CATS[c].items.length > 1) this.wheelCat = c;
      else { this.wheelCat = c; this.closeWheel(this.wheelItem(c)); return done(); }
    }
    if (inp.tapped('mouse0') || padTap(0)) { this.fireBlock = true; this.closeWheel(this.wheelItem(this.wheelCat)); return done(); }
    if (padTap(1)) { this.closeWheel(undefined); return done(); }
    // a number key picks straight away (the normal key path) and shuts the wheel
    if (['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'].some((k) => inp.tapped(k))) { this.closeWheel(undefined); return done(); }
    this.drawWheel();
    done();
  }
  /** pick: the weapon to take, null = fists, undefined = keep what is in your hands */
  private closeWheel(pick: WeaponId | null | undefined) {
    if (pick !== undefined && pick !== this.arsenal.target) this.arsenal.select(pick);
    this.wheelOn = false; this.input.wheelOpen = false; this.wheelTapped = -2;
    const el = this.ui.wwheel;
    if (el) {   // fades out (no flash of the world between frames), then leaves the page layout
      el.classList.add('out');
      if (this.wheelHideT) clearTimeout(this.wheelHideT);
      this.wheelHideT = setTimeout(() => { this.wheelHideT = null; if (!this.wheelOn) el.classList.add('hidden'); }, 140);
    }
    document.body.classList.remove('wheel');
  }
  private drawWheel() {
    const el = this.ui.wwheel, ars = this.arsenal;
    if (!el) return;
    const N = WHEEL_CATS.length, c = this.wheelCat, id = this.wheelItem(c), cat = WHEEL_CATS[c];
    const ammoOf = (w: WeaponId | null) => !w ? '' : w === 'grenade' || w === 'sticky' ? `× ${ars.ammo[w]}` : `${ars.ammo[w]} / ∞`;
    const k = (t: string) => `<kbd>${t}</kbd>`;
    const hint = this.input.touchMode ? (cat.items.length > 1 ? 'Tap again to equip · arrows to switch' : 'Tap a weapon to equip')
      : this.wheelKey === 'LB' ? `Stick to choose · ${k('RB')} switch · release ${k('LB')} to equip`
      : this.wheelSticky ? `Click to equip · ${k('Scroll')} or ${k('Q')} switch · ${k(this.wheelKey)} closes` : `Point to choose · ${k('Scroll')} or ${k('Q')} switch · release ${k(this.wheelKey)} to equip`;
    const key = `${c}|${this.wheelVar.join(',')}|${ammoOf(id)}|${ars.target}|${hint}|${ars.stickyCount}`;
    if (key === this.wheelDrawn) return;
    this.wheelDrawn = key;
    // the highlight swings the short way round to the new group
    const want = c * (360 / N), dd = ((want - this.wheelHl) % 360 + 540) % 360 - 180;
    this.wheelHl += dd;
    const hl = el.querySelector('.hl') as SVGGElement | null;
    if (hl) { hl.style.transform = `rotate(${this.wheelHl}deg)`; requestAnimationFrame(() => hl.style.removeProperty('transition')); }
    const [tc] = this.wheelFind(ars.target);
    el.querySelectorAll<HTMLElement>('.slot').forEach((s) => {
      const i = Number(s.dataset.i), w = this.wheelItem(i), its = WHEEL_CATS[i].items;
      s.classList.toggle('on', i === c); s.classList.toggle('cur', i === tc);
      const img = s.querySelector('img') as HTMLImageElement, src = `${this.assetBase}/assets/icons/hud/${w ?? 'fists'}.png`;
      if (img.dataset.src !== src) { img.dataset.src = src; img.src = src; }
      (s.querySelector('.am') as HTMLElement).textContent = ammoOf(w);
      s.querySelectorAll<HTMLElement>('.dots i').forEach((d, k) => d.classList.toggle('on', k === this.wheelVar[i] % its.length));
    });
    el.classList.toggle('multi', cat.items.length > 1);
    el.querySelector('.cat')!.textContent = cat.name;
    el.querySelector('.nm')!.textContent = id ? WEAPONS[id].name : 'Fists';
    const big = el.querySelector('.big') as HTMLElement, sub = el.querySelector('.sub') as HTMLElement;
    if (!id) { big.textContent = '—'; sub.textContent = 'Punch · kick'; }
    else if (id === 'grenade') { big.textContent = `${ars.ammo[id]}`; sub.textContent = 'Grenades'; }
    else if (id === 'sticky') { big.textContent = `${ars.ammo[id]}`; sub.textContent = ars.stickyCount ? `Bombs · ${ars.stickyCount} placed · K detonates` : 'Bombs · K detonates'; }
    else { big.innerHTML = `${ars.ammo[id]}<small> / ${WEAPONS[id].mag}</small>`; sub.textContent = 'Magazine · reserve ∞'; }
    const st = WSTATS[id ?? 'fists'];
    el.querySelectorAll<HTMLElement>('.stats b').forEach((b, k) => { b.style.transform = `scaleX(${st[k]})`; });
    el.querySelector('.hint')!.innerHTML = hint;
  }

  step(dt: number) {
    // the weapon wheel slows the world down while it is open
    this.updateWheel(dt);
    if (this.wheelOn) dt *= 0.3;
    this.t += dt;
    const inp = this.input;
    const pl = this.player;
    if (inp.hit('mute')) {
      const m = this.sound.toggleMute();
      this.toast(m ? 'Sound off' : 'Sound on');
      $('mute')?.classList.toggle('hidden', !m);
    }
    if (inp.hit('cam')) {
      this.camMode = (this.camMode + 1) % 3;
      this.toast(`Camera: ${['normal', 'far', this.player.vehicle && this.player.vehicle.type !== 'heli' ? 'cockpit' : 'close'][this.camMode]}`);
    }
    // smoothed mouse look: input goes into a small buffer that is played out over ~40 ms (no jitter, no lag feel)
    this.lookX += inp.camYawDelta; this.lookY += inp.camPitchDelta;
    const lk = 1 - Math.exp(-dt * 28), ax = this.lookX * lk, ay = this.lookY * lk;
    this.lookX -= ax; this.lookY -= ay;
    this.camYaw += ax;
    this.camPitch = clamp(this.camPitch + ay, this.arsenal?.current && !this.player.vehicle ? -0.75 : -0.35, 1.25);
    if (inp.camYawDelta || inp.camPitchDelta || Math.abs(this.lookX) > 1e-4) this.camIdle = 0; else this.camIdle += dt;

    if (this.downT >= 0 || this.bustedT >= 0) this.hint('');   // no "get in the car" while lying on the road
    if (this.downT >= 0) {
      this.downT += dt;
      pl.human.lieDown(this.downT);
      if (this.downT > 3.5) { this.downT = -1; this.playerHp = 100; pl.human.standUp(); this.respawn('hospital'); }
    } else if (this.bustedT >= 0) {
      this.bustedT += dt;
      if (this.bustedT > 2.6) this.respawn('busted');
    } else if (this.chute) this.updateChute(dt);
    else if (this.cab) this.updateCab(dt);
    else if (this.boarding) this.updateBoarding(dt);
    else if (pl.vehicle) this.updateDriving(dt);
    else this.updateOnFoot(dt);

    this.duties.update(dt);
    this.cabin.update(dt, this.camera.position, this.traffic.vehicles);
    this.crewFigures();
    this.assembly?.update(dt);
    this.convoy?.update(dt);
    this.precinct?.update(dt);
    // uniforms for people models, worked out a little each frame in the first seconds (no stall on the first guard)
    if (!this.dressReady) this.dressReady = prepareDressMasks(1.5);
    const obstacles: { x: number; z: number }[] = [{ x: pl.x, z: pl.z }];
    // everyone on foot, and anyone lying in the road: drivers see them and stop (nobody drives over a body)
    for (const p of this.peds) if (!p.dead) obstacles.push(p);
    this.traffic.update(dt, pl.x, pl.z, obstacles, this.t);
    // parked / abandoned vehicles coast to a stop
    // road rage: a driver you rammed comes after you, then gets out
    for (const v of this.traffic.vehicles) if (v.rageT > 0 && v.driver === 'ai' && !v.ai && !v.dead) {
      v.rageT -= dt;
      this.police.pursue(v, pl.x, pl.z, dt, Math.random() < dt, true);
      if (v.rageT <= 0 || v.wrecked) { v.rageT = 0; v.setDriver(null); this.ejectDriver(v, Math.random() < 0.6); }
    }
    // parked / abandoned vehicles coast to a stop; one whose driver was shot rolls on, drifting off line
    for (const v of this.traffic.vehicles) if (v.type === 'heli' && !v.driver && !v.dead && (v.airborne || v.rpm > 0.01 || Math.hypot(v.vx, v.vz) > 0.05)) {
      const im = v.fly(dt, 0, 0, false, false, this.world, false);   // nobody at the controls: it winds down / falls
      if (im > 4) this.crashFx(v, im);
    }
    Vehicle.updateDebris(dt, this.world);
    this.vehicleExtras(dt);
    for (const v of this.traffic.vehicles) if (!v.driver && !v.dead && v.type !== 'heli' && (Math.hypot(v.vx, v.vz) > 0.05 || Math.abs(v.w) > 0.02 || v.airborne || v.roll || v.pitch)) {
      const im = v.occDead ? v.drive(dt, 0, 0, v.deadSteer, false, this.world, true) : v.drive(dt, 0, 1, 0, false, this.world, true);
      if (im > 6) this.crashFx(v, im);
      this.vehicleVsProps(v);
    }

    const res0 = this.police.update(dt, pl.x, pl.z, pl.vehicle ? Math.abs(pl.vehicle.speed) : 99, this.t);
    const res = this.updateCops(dt) ?? res0;
    if (res === 'busted' && this.bustedT < 0) { stat('arrest'); this.bustedT = 0; this.banner('BUSTED', 2.6); this.sound.beep(220, 0.5); }
    if (res === 'evaded') { stat('escape'); this.banner('LOST THEM', 1.8); this.sound.beep(1200, 0.15); }

    this.vehicleCollisions(dt);
    this.updatePeds(dt);
    const ctx = (this.arsenal as unknown as { ctx: { peds: Ped[]; vehicles: Vehicle[] } }).ctx;
    ctx.peds = this.peds; ctx.vehicles = this.traffic.vehicles;
    this.updateWeapons(dt);
    this.props?.update(dt);
    this.nearTrees?.update(dt, this.camera.position.x, this.camera.position.z);
    this.flag?.update(this.t, this.camera.position.x, this.camera.position.z);

    for (const v of this.traffic.vehicles) v.sync(this.t);
    if (pl.vehicle) pl.human.group.visible = false;

    this.updateCamera(dt);
    Vehicle.cam.x = this.camera.position.x; Vehicle.cam.z = this.camera.position.z; Human.cam.x = Vehicle.cam.x; Human.cam.z = Vehicle.cam.z;
    this.world.update(this.camera.position.x, this.camera.position.z);
    this.updateAudio();
    this.hud(dt);
    this.renderFrame(dt);
  }

  private pvx = 0; private pvz = 0; private knockT = -1;
  private updateOnFoot(dt: number) {
    const pl = this.player, inp = this.input;
    if (this.knockT >= 0) {   // knocked over by a vehicle: slide, lie, get up
      this.knockT += dt;
      this.pvx *= Math.exp(-3 * dt); this.pvz *= Math.exp(-3 * dt);
      pl.x += this.pvx * dt; pl.z += this.pvz * dt;
      const p = { x: pl.x, z: pl.z }; this.world.resolveCircle(p, 0.35, pl.y); pl.x = p.x; pl.z = p.z;
      pl.human.lieDown(Math.min(this.knockT, 1.3 - Math.max(0, this.knockT - 1.3)));
      if (this.knockT > 2.4) { this.knockT = -1; pl.human.standUp(); }
      pl.speed = 0;
      return;
    }
    const { f, r } = inp.axes();
    const fx = Math.cos(this.camYaw), fz = Math.sin(this.camYaw);
    let mx = f * fx - r * fz, mz = f * fz + r * fx;
    const l = Math.min(1, Math.hypot(mx, mz));
    const armed = this.aiming;
    // jog by default, Shift = sprint, Alt = walk; aiming = slower. Game speeds (a bit above real life, Puneet 10 Dec):
    // walk 2.0, sprint 7.2 m/s; Puneet 11 Dec: normal movement = sprint speed (7.2). Minigun: a heavy, slow walk.
    const heavy = this.arsenal?.current === 'minigun' ? 0.6 : 1;
    const top = (armed ? (inp.run ? 5.2 : inp.walk ? 1.7 : 2.6) : inp.walk ? 2.0 : 7.2) * heavy;
    if (l > 0.1) { const k = Math.hypot(mx, mz); mx = (mx / k) * top * l; mz = (mz / k) * top * l; } else { mx = 0; mz = 0; }
    const h0 = pl.h;
    if (armed) {
      // aiming: strafe freely (momentum towards the wanted velocity), body faces where the gun points
      const dvx = mx - this.pvx, dvz = mz - this.pvz, dv = Math.hypot(dvx, dvz);
      const step = Math.min(dv, (l > 0.1 ? 16 : 13) * dt);
      if (dv > 1e-4) { this.pvx += (dvx / dv) * step; this.pvz += (dvz / dv) * step; }
      pl.h += angleDiff(pl.h, this.camYaw + (this.arsenal.def?.twoHand && this.arsenal.current !== 'rpg' ? 0.42 : 0)) * Math.min(1, dt * 18);   // rifles: bladed stance
    } else {
      // free running: you go where you face. Turn towards the stick (on the spot from a standstill, wide arcs
      // at a sprint), slow down for sharp turns, ease into a jog / sprint and stop in a couple of steps.
      const cur = Math.hypot(this.pvx, this.pvz);
      let want = l > 0.1 ? top * l : 0;
      if (want > 0) {
        const diff = angleDiff(pl.h, Math.atan2(mz, mx));
        const carry = this.arsenal?.current ? HANDLING[CAT[this.arsenal.current]].turn : 1;
        const maxTurn = (cur > 5 ? 5 : cur > 2 ? 8.5 : 13) * dt * carry;
        pl.h += clamp(diff, -maxTurn, maxTurn);
        want *= clamp(Math.cos(angleDiff(pl.h, Math.atan2(mz, mx))) * 1.25, cur < 1 ? 0.05 : 0.3, 1);
      }
      // pick-up is quick to a jog, a sprint winds up over ~¾ s; stopping takes a couple of steps (longer from a sprint)
      const acc = want > cur ? (cur > 3.4 ? 3.4 : cur < 1 ? 9 : 11) : want > 0 ? 7 : cur > 4 ? 10 : 14;
      const sp = cur + clamp(want - cur, -acc * dt, acc * dt);
      this.pvx = Math.cos(pl.h) * sp; this.pvz = Math.sin(pl.h) * sp;
    }
    const spd = Math.hypot(this.pvx, this.pvz);
    const yawRate = angleDiff(h0, pl.h) / Math.max(dt, 1e-3);
    pl.human.lean += (clamp(yawRate * spd * 0.03, -0.22, 0.22) - pl.human.lean) * Math.min(1, dt * 8);
    pl.speed = spd;
    pl.x += this.pvx * dt;
    pl.z += this.pvz * dt;
    const p = { x: pl.x, z: pl.z };
    if (this.world.resolveCircle(p, 0.35, pl.y).hit) { this.pvx *= 0.6; this.pvz *= 0.6; }   // brush along walls
    this.props?.pushOut(p, 0.35);
    // vehicles: blocked by parked ones, knocked down by moving ones
    for (const v of this.traffic.vehicles) {
      if (v.dead || Math.abs(v.x - p.x) > 8 || Math.abs(v.z - p.z) > 8) continue;
      for (const c of v.circles()) {
        const dx = p.x - c.x, dz = p.z - c.z, d = Math.hypot(dx, dz), min = c.r + 0.35;
        if (d >= min || d < 1e-4) continue;
        const vs = Math.hypot(v.vx, v.vz);
        if (vs > 5 && (v.vx * dx + v.vz * dz) / d > 2.5) {   // it is driving into us
          this.knockT = 0;
          this.pvx = v.vx * 0.8 + (dx / d) * 2; this.pvz = v.vz * 0.8 + (dz / d) * 2;
          const c2 = Math.cos(pl.h), s2 = Math.sin(pl.h);
          pl.human.setFall(this.pvx * c2 + this.pvz * s2, -this.pvx * s2 + this.pvz * c2);
          this.sound.crash(vs);
          this.hurtPlayer(vs * 4.5, v.x, v.z);
          v.speed *= 0.85;
          return;
        }
        p.x = c.x + (dx / d) * min; p.z = c.z + (dz / d) * min;
      }
    }
    pl.x = p.x; pl.z = p.z;
    // ground, flyover deck or a roof (after a parachute landing); walk off an edge and you fall
    const gy = Math.max(this.world.heightAt(pl.x, pl.z, pl.y), pl.y > 2 ? this.world.roofAt(pl.x, pl.z, pl.y) : -Infinity);
    if (pl.y - gy > 0.4) {
      this.fallV += 9.8 * dt;
      pl.y = Math.max(gy, pl.y - this.fallV * dt);
    } else {
      if (this.fallV > 11) this.hurtPlayer((this.fallV - 11) * 9, pl.x, pl.z);   // a long drop hurts (6+ m)
      this.fallV = 0;
      pl.y = gy;
    }
    pl.human.animate(dt, pl.speed);

    const near = this.nearestVehicle(6.5);
    // someone right next to you: you can become them
    let who: Ped | null = null, wd = 2.6;
    for (const p of this.peds) {
      if (p.down > 0 || p.cop || p.angryT > 0) continue;
      const d = Math.hypot(p.x - pl.x, p.z - pl.z);
      if (d < wd) { wd = d; who = p; }
    }
    this.hint(near ? `${inp.touchMode ? 'ENTER' : 'E'} — get in the ${near.name}` : who && !inp.touchMode ? `Y — play as ${who.name} (${who.roleLabel})` : '');
    if (inp.hit('enter') && near) this.startBoarding(near);
    else if (who && inp.tapped('y')) this.switchTo(who);
  }

  private updateDriving(dt: number) {
    const pl = this.player, v = pl.vehicle!, inp = this.input;
    const { f, r } = inp.axes();
    // lamps and doors from the driver's seat
    if (inp.tapped('l')) { v.headMode = (v.headMode + 1) % 3; this.sound.beep(1500, 0.03); }
    if (inp.tapped('z')) v.indicator = v.indicator === -1 ? 0 : -1;
    if (inp.tapped('x')) v.indicator = v.indicator === 1 ? 0 : 1;
    if (inp.tapped('b')) v.indicator = v.indicator === 2 ? 0 : 2;
    if (inp.tapped('o')) v.toggleDoor('driver');
    if (inp.tapped('i')) v.toggleDoor('all');
    if (inp.tapped('n')) this.setNight(!this.night);
    if (v.type === 'heli') {
      // SPACE = climb, SHIFT = descend, W/S = nose down/up, A/D = turn
      const im = v.fly(dt, f, r, inp.brake, inp.run, this.world, true);
      if (im > 4) this.crashFx(v, im);
      pl.x = v.x; pl.z = v.z; pl.y = v.y; pl.h = v.h; pl.speed = Math.hypot(v.vx, v.vz);
      const alt = v.y - Math.max(0, this.world.heightAt(v.x, v.z, v.y));
      const E = inp.touchMode ? 'ENTER' : 'E';
      this.hint(v.rpm < 0.9 ? 'Rotor spinning up…' : !v.airborne && Math.abs(v.speed) < 2 && this.t % 6 < 2.5 ? `${E} — get out · ${inp.touchMode ? 'UP' : 'SPACE'} — take off`
        : v.airborne ? `ALT ${Math.round(alt)} m${alt > 12 ? ` · ${E} — jump (parachute)` : ''}` : '');
      if (inp.hit('enter')) {
        if (!v.airborne && Math.hypot(v.vx, v.vz) < 2) this.startExit();
        else if (alt > 12) this.bailOut(v);
      }
      return;
    }
    // indicators cancel themselves after the turn
    if ((v.indicator === -1 || v.indicator === 1) && Math.abs(v.steerVis) > 0.25) v.userData.indTurned = true;
    else if (v.userData.indTurned && Math.abs(v.steerVis) < 0.05) { v.indicator = 0; v.userData.indTurned = false; }
    // E while moving: stop first, then step out (at speed you'd fall out, so the car brakes for you)
    if (inp.hit('enter')) this.exitWanted = true;
    if (this.exitWanted && (f > 0.5 || f < -0.5) && Math.abs(v.speed) > 2) this.exitWanted = false;   // changed your mind
    const stopping = this.exitWanted && Math.abs(v.speed) > 0.6;
    // W = gas, S = brake then reverse, Space = handbrake (drift)
    const impact = stopping ? v.drive(dt, 0, 1, r, false, this.world, true) : v.drive(dt, Math.max(0, f), Math.max(0, -f), r, inp.brake, this.world);
    if (impact > 3) this.crashFx(v, impact);
    this.vehicleVsProps(v);
    pl.x = v.x; pl.z = v.z; pl.y = v.y; pl.h = v.h; pl.speed = Math.abs(v.speed);
    this.hint(Math.abs(v.speed) < 4 && this.t % 6 < 2.5 ? `${inp.touchMode ? 'ENTER' : 'E'} — get out` : '');
    if (this.exitWanted && Math.abs(v.speed) <= 0.6) { this.exitWanted = false; this.startExit(); }
  }

  /** Lamp posts: snap when hit fast, block when bumped slowly. */
  private vehicleVsProps(v: Vehicle) {
    if (!this.props) return;
    for (const c of v.circles()) {
      const r = this.props.hitByVehicle(c.x, c.z, c.r, v.vx, v.vz, (x, z, sp) => {
        this.sound.crash(Math.min(8, sp * 0.5));
        this.effects.impact(x, 1, z, true);
        if (v === this.player.vehicle) this.effects.shake = Math.max(this.effects.shake, 0.25);
        v.vx *= 0.86; v.vz *= 0.86; v.w += (Math.random() - 0.5) * 0.6;
        this.crashDamage(v, sp * 0.6);
      });
      if (r.blocked) {
        const vn = v.vx * r.nx + v.vz * r.nz;
        if (vn < 0) { v.vx -= r.nx * vn * 1.2; v.vz -= r.nz * vn * 1.2; }
        v.x += r.nx * 0.05; v.z += r.nz * 0.05;
      }
    }
  }

  /** A crash counts towards smoke, fire and the blast (see Vehicle.registerCrash). */
  private crashDamage(v: Vehicle, impact: number) {
    if (!v.registerCrash(impact, this.t)) return;
    this.arsenal?.blowUp(v);
  }

  /** Crash feedback: sound, shake, sparks, damage. */
  private crashFx(v: Vehicle, impact: number, x = v.x, z = v.z) {
    if (this.t - v.lastImpact < 0.25) return;
    v.lastImpact = this.t;
    this.sound.crash(impact);
    if (v === this.player.vehicle && this.effects) this.effects.shake = Math.max(this.effects.shake, Math.min(0.8, impact * 0.05));
    this.effects?.impact(x, v.y + 0.7, z, impact > 8);
    this.crashDamage(v, impact);
    if (impact > 13 && Math.random() < 0.45 && v.puncture(x, z)) this.sound.pop();
    // crumple where it hit; a hard one breaks the glass
    if (impact > 5) v.dent(x, v.y + 0.6, z, (impact - 5) * 0.012);
    if (impact > 16) { v.smashGlass(); this.effects?.glass(x, v.y + 1.1, z, 1); }
    // people nearby stop and look at a loud crash (the ones right next to it jump back)
    if (impact > 8) for (const p of this.peds) if (!p.task && Math.abs(p.x - x) < 28 && Math.abs(p.z - z) < 28) p.startle(x, z);
  }

  /** The driver climbs out: angry ones come for the player, the rest run off. */
  private ejectDriver(v: Vehicle, angry: boolean): Ped | null {
    const p = new Ped();
    const sx = -Math.sin(v.h) * 1.9, sz = Math.cos(v.h) * 1.9;
    if (!p.placeAt(this.world, v.x + sx, v.z + sz)) return null;
    p.x = v.x + sx; p.z = v.z + sz; p.h = v.h + Math.PI / 2;
    if (angry) { p.angryT = 15; p.brave = true; }
    else { p.flee(v.x, v.z, Math.cos(v.h), Math.sin(v.h)); p.fleeT = 2; p.panic(this.player.x, this.player.z); }
    this.peds.push(p); this.scene.add(p.human.group);
    return p;
  }

  /** How an ambient driver reacts to being hit hard. */
  private driverReacts(v: Vehicle, byPlayer: boolean) {
    v.ai = null;
    if (v.type === 'police' || v.driver !== 'ai') { v.driver = null; return; }
    const r = Math.random();
    if (byPlayer && r < 0.2 + 0.5 * v.aggr && !v.wrecked) { v.rageT = 9 + 6 * v.aggr; return; }   // stays in, comes after you
    v.setDriver(null);
    this.ejectDriver(v, byPlayer && r < 0.7);
  }

  /** Character switch: the player becomes this person; the old body walks on as a stranger. */
  switchTo(p: Ped) {
    const pl = this.player;
    const mine = pl.human;
    pl.human = p.human; p.human = mine;
    const px = pl.x, pz = pl.z, ph = pl.h;
    pl.x = p.x; pl.z = p.z; pl.h = p.h; this.pvx = this.pvz = 0;
    p.x = px; p.z = pz; p.h = ph;
    if (p.gun) { this.scene.remove(p.gun); p.gun = null; }
    this.pedRigs.delete(p);
    const name = p.name, role = p.roleLabel;
    p.assignRole();
    p.surrenderT = p.angryT = p.fleeT = 0; p.pauseT = 1.5;
    pl.human.standUp();
    pl.human.group.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
    p.human.group.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = false; });
    this.arms = pl.human.real ? findArms(pl.human.real.root) : null;
    Vehicle.playerModel = pl.human.real?.name;
    this.playerHp = 100;
    this.banner(name.toUpperCase(), 2.2, false, `Now playing · ${role}`);
    this.sound.beep(880, 0.08);
  }

  assembly: Assembly | null = null;
  convoy: Convoy | null = null;
  private dressReady = false;
  private pedTrimT = 1;
  precinct: Precinct | null = null;
  private copBustT = 0;
  private copStopT = new WeakMap<Vehicle, number>();
  /** what the police as a whole know: where the suspect was last seen, and when (shared over the radio) */
  private copIntel = { x: 0, z: 0, t: -99 };
  private copWarnT = -99; private copWarnedArmed = false;
  /** what reaches the other officers over the radio: the shared sighting, passed on every ~1.5 s (not instantly) */
  private copHeard = { x: 0, z: 0, t: -99 }; private copRelayT = 0; private copRadioT = -99;
  /** an officer gets on the radio (left hand to the shoulder set) and the call is heard */
  private copRadio(p: Ped, msg: string) {
    if (this.t - this.copRadioT < 16 || p.radioT > 0) return;
    this.copRadioT = this.t; p.radioT = 2.2 + Math.random() * 1.2;
    this.toast(`Police radio: "${msg}"`, 2.6);
  }

  /** True when (x, z) is out of the player's sight: behind the camera, past a building, or far off.
      New people, traffic and police only appear (or are taken away) there. */
  hiddenAt(x: number, z: number, far = 190) {
    const c = this.camera.position, dx = x - c.x, dz = z - c.z, d = Math.hypot(dx, dz);
    if (d > far) return true;
    if (d < 14) return false;
    const f = this.camera.getWorldDirection(this.tmpV), fl = Math.hypot(f.x, f.z) || 1;
    const half = Math.atan(Math.tan((this.camera.fov * Math.PI) / 360) * this.camera.aspect) + 0.22;
    if ((dx * f.x + dz * f.z) / (d * fl) < Math.cos(half)) return true;   // outside the view (with a margin)
    return !this.sightClear(c.x, c.z, x, z);
  }
  private tmpV = new THREE.Vector3();
  /** no building between the two points (sampled every ~4 m) */
  sightClear(ax: number, az: number, bx: number, bz: number) {
    const d = Math.hypot(bx - ax, bz - az), n = Math.min(40, Math.ceil(d / 4));
    for (let i = 1; i < n; i++) { const f = i / n; if (this.world.wallAt(ax + (bx - ax) * f, az + (bz - az) * f, 0)) return false; }
    return true;
  }

  /** Police on foot. A patrol car pulls up and stops; then the officers open their doors and get out (one after
      the other), take cover behind their car on the side away from you, shout a warning, and only shoot when
      they can actually see you and you are a real threat (armed, or 2+ stars) — after a human reaction time and
      in short bursts. Lose them and they go to where you were last seen and search; get far away and they walk
      back, get in through the doors and the chase goes on. */
  private updateCops(dt: number): 'busted' | null {
    const pl = this.player, pol = this.police;
    const armed = !!this.arsenal?.current;
    const shootMode = this.copThreat();
    const fast = !!pl.vehicle && Math.abs(pl.vehicle.speed) > 12;
    for (const v of pol.chasers) {
      const d = Math.hypot(v.x - pl.x, v.z - pl.z);
      const still = Math.hypot(v.vx, v.vz) < 0.4 ? (this.copStopT.get(v) ?? 0) + dt : 0;
      this.copStopT.set(v, still);
      // out only once the car has fully stopped (never from a moving car), close enough, and you are not racing off
      // (or pulled up at the kerb of the road nearest you, a bit further off)
      if (!v.deployed && pol.respondT <= 0 && (d < 48 || (pol.pulled.has(v) && d < 140)) && still > 0.45 && (!pl.vehicle || Math.abs(pl.vehicle.speed) < 4)) this.deployCrew(v);
    }
    if (this.t - this.copRelayT > 1.5) { this.copRelayT = this.t; this.copHeard = { ...this.copIntel }; }
    // officers whose car has gone (left behind, wrecked) count as on their own
    let near = Infinity;
    const seenNow = this.downT < 0;
    for (const p of this.peds) {
      if (!p.cop || p.down > 0 || p.dead) continue;
      const v = p.copCar as Vehicle | null;
      const dx = pl.x - p.x, dz = pl.z - p.z, d = Math.hypot(dx, dz);
      if (!p.copState) {
        // an officer on duty (picket, gate, patrol) near trouble joins in; far away they stay at their post
        if (pol.stars > 0 && d < 70 && !v) {
          p.task = null; p.copState = shootMode ? 'engage' : 'approach'; p.lastX = pl.x; p.lastZ = pl.z; p.aimT = 1.6 + Math.random() * 1.4;
          p.copRole = Math.random() < 0.5 ? 'flank' : 'advance'; p.known = false; p.spot = 0.3; p.raise = 0; p.holdOn = false;
        }
        else continue;
      }
      if (p.task) continue;
      if (pol.stars === 0 && !v) {   // over: back to their duty
        p.copState = ''; p.angryT = 0; p.target = null; p.away = true; if (p.gun) p.gun.visible = false;
        continue;
      }
      near = Math.min(near, d);
      // what this officer can see: in range, in front of them or close, nothing solid in between
      const facing = (Math.cos(p.h) * dx + Math.sin(p.h) * dz) / (d || 1);
      const inView = seenNow && d < 95 && (facing > -0.2 || d < 12) && this.sightClear(p.x, p.z, pl.x, pl.z);
      // noticing takes a moment: quick close up or when shots are fired, slow for a still figure far off; and now
      // and then an officer loses track for a moment (glances away, someone walks past)
      const loud = this.t - this.lastFireT < 2 || (!!pl.vehicle && Math.abs(pl.vehicle.speed) > 8);
      if (inView) p.spot = Math.min(1, p.spot + dt * (d < 14 ? 3 : 50 / (d + 15)) * (loud ? 2.2 : 1));
      else p.spot = Math.max(0, p.spot - dt * 0.45);
      if (p.spot >= 1 && Math.random() < dt * 0.05) p.spot = 0.45;
      const sees = inView && p.spot >= 1;
      p.radioT -= dt;
      // nerves: up close to an armed suspect, under fire; settling again slowly
      p.stress = Math.max(0, Math.min(1, p.stress + dt * ((d < 9 && armed ? 0.12 : 0) + (this.t - this.lastFireT < 0.6 && d < 40 ? 0.35 : 0) - 0.07)));
      if (sees) {
        p.seeT += dt; p.lostT = 0; p.lastX = pl.x; p.lastZ = pl.z; this.copIntel = { x: pl.x, z: pl.z, t: this.t };
        // a proper look first (who is it, armed?) before anything else; the one at the car calls it in
        if (!p.known && p.seeT > 0.5 + Math.random() * 0.6) {
          p.known = true;
          if (p.copRole === 'door' || !v) this.copRadio(p, armed ? 'Control, armed suspect sighted, requesting backup' : 'Control, suspect in sight, moving in');
        }
      } else {
        if (p.seeT > 0 && p.known && p.lostT === 0 && pol.stars > 1 && Math.random() < 0.3) this.copRadio(p, 'Lost visual, suspect moving, check the lanes');
        p.seeT = 0; p.lostT += dt;
        // over the radio: where someone else last saw you (as it was passed on a moment ago)
        if (this.t - this.copHeard.t < 7 && p.lostT > 0.8) { p.lastX = this.copHeard.x; p.lastZ = this.copHeard.z; }
      }
      if (pol.stars === 0 && p.copState !== 'return') p.copState = 'return';
      // you drove off / got far away: back to the car
      if (p.copState !== 'return' && v && !v.dead && v.driver !== 'player' && (d > 85 || (fast && d > 35))) p.copState = 'return';
      if (p.copState === 'return' && pol.stars > 0 && d < 30 && !fast) p.copState = 'cover';
      p.angryT = p.copState === 'return' || pol.stars === 0 ? 0 : 99;
      p.target = p.angryT > 0 ? pl : null;
      switch (p.copState) {
        case 'cover': {
          // each to their own part: 'door' behind the car (the far side from you), 'flank' to something solid off to
          // one side (a pillar, a tree, a parked car), 'advance' moves up. Every so often a flanker shifts to another
          // spot instead of staying put (and the spot is only as good as what they found, not a perfect one).
          if (p.copRole === 'advance' && p.known && shootMode) { p.copState = 'engage'; break; }
          p.strafeT -= dt;
          if (p.copRole === 'flank' && p.known && (!p.holdOn || (p.strafeT <= 0 && Math.random() < 0.4))) {
            p.strafeT = 6 + Math.random() * 7;
            const near = Ped.parked.filter((o) => Math.abs(o.x - p.x) < 16 && Math.abs(o.z - p.z) < 16);
            const cs = this.world.coverSpot(p.x + (Math.random() - 0.5) * 6, p.z + (Math.random() - 0.5) * 6, p.lastX, p.lastZ, 15, near);
            if (cs && Math.hypot(cs.x - p.lastX, cs.z - p.lastZ) > 6) { p.holdX = cs.x; p.holdZ = cs.z; p.holdOn = true; }
            else if (!p.holdOn) p.copRole = 'door';
          } else if (p.strafeT <= 0) p.strafeT = 6 + Math.random() * 7;
          const c = p.copRole === 'flank' && p.holdOn ? { x: p.holdX, z: p.holdZ }
            : v && !v.dead && Math.hypot(v.x - p.x, v.z - p.z) < 14 ? this.copCover(v, p) : null;
          if (!c || !shootMode) { p.copState = shootMode ? 'engage' : 'approach'; break; }
          const moving = Math.hypot(c.x - p.x, c.z - p.z) > 1;
          p.copStep(dt, this.world, c.x, c.z, p.lastX, p.lastZ, moving && p.copRole === 'flank' ? 3.6 : 3.2);
          if (p.lostT > 3.5) { p.copState = 'search'; p.searchT = 0; }
          else if (Math.hypot(p.lastX - p.x, p.lastZ - p.z) > 32) p.copState = 'engage';   // you moved off: go after you
          break;
        }
        case 'engage': {
          // close in to a firing distance with a clear view; side-steps instead of standing like a post
          const want = 14, dl = Math.hypot(p.lastX - p.x, p.lastZ - p.z) || 1;
          let gx = p.x, gz = p.z, sp = 1.3;
          if (dl > want + 4 || !sees) { gx = p.lastX - ((p.lastX - p.x) / dl) * want; gz = p.lastZ - ((p.lastZ - p.z) / dl) * want; sp = sees ? 2.4 : 3.6; }
          else {
            p.strafeT -= dt;
            if (p.strafeT <= 0) { p.strafeT = 1.4 + Math.random() * 2.2; p.searchT = Math.random() < 0.55 ? (Math.random() < 0.5 ? 1 : -1) : 0; }
            gx = p.x - (dz / (d || 1)) * p.searchT * 1.5; gz = p.z + (dx / (d || 1)) * p.searchT * 1.5; sp = 1.1;
          }
          p.copStep(dt, this.world, gx, gz, p.lastX, p.lastZ, sp);
          if (p.lostT > 4) { p.copState = 'search'; p.searchT = 0; }
          if (!shootMode) p.copState = 'approach';
          break;
        }
        case 'approach': {
          // a minor offence and no gun on you: walk up, gun drawn but low, to arrest. The driver usually stays by
          // the car (on the radio, covering the partner) while the partner walks up.
          if (p.copRole === 'door' && p.copDriver && v && !v.dead && this.peds.some((o) => o !== p && o.copCar === v && o.copState === 'approach' && o.down === 0 && !o.dead)) {
            const c = this.copCover(v, p);
            p.copStep(dt, this.world, c.x, c.z, pl.x, pl.z, 2.2);
            if (shootMode) { p.copState = 'cover'; p.seeT = 0; p.aimT = 0.9 + Math.random() * 0.8; }
            break;
          }
          p.copStep(dt, this.world, pl.x - (dx / (d || 1)) * 1.3, pl.z - (dz / (d || 1)) * 1.3, pl.x, pl.z, d > 8 ? 2.6 : 1.5);
          // you pulled a gun: back to cover first; the first shot needs a fresh look and a moment to aim
          if (shootMode) { p.copState = v && !v.dead && Math.hypot(v.x - p.x, v.z - p.z) < 10 ? 'cover' : 'engage'; p.seeT = 0; p.aimT = 0.9 + Math.random() * 0.8; }
          break;
        }
        case 'search': {
          // go to where you were last seen, then look around there
          const dl = Math.hypot(p.lastX - p.x, p.lastZ - p.z);
          if (dl > 3) p.copStep(dt, this.world, p.lastX, p.lastZ, p.lastX, p.lastZ, 3.0);
          else {
            p.searchT += dt;
            const a = p.h + Math.sin(this.t * 0.9 + p.x) * 1.2;
            p.copStep(dt, this.world, p.x, p.z, p.x + Math.cos(a) * 5, p.z + Math.sin(a) * 5, 0);
            if (p.searchT > 9) { p.copState = 'return'; p.searchT = 0; }
          }
          if (p.seeT > 0.3) p.copState = 'engage';
          break;
        }
        case 'return': {
          if (!v || v.dead || v.wrecked || v.driver === 'player') { p.copState = 'search'; p.lostT = 10; break; }
          const ds = this.duties;
          const door = p.copDriver ? v.driverDoor : v.passengerDoor ?? v.driverDoor;
          ds.board(p, v, door, false, () => {
            p.copState = '';
            // all who can are back in: off again (or, the chase over, away once out of sight)
            const out = this.peds.some((o) => o.copCar === v && !o.dead && o.down === 0 && o.copState);
            if (!out) {
              v.deployed = false; v.crewOut = false; v.setDriver('police');
              if (pol.stars === 0 || !pol.chasers.includes(v)) { if (!pol.leaving.includes(v)) pol.leaving.push(v); v.driver = 'police'; }
            }
          });
          p.angryT = 0; if (p.gun) p.gun.visible = false;
          break;
        }
      }
    }
    // a car whose crew are all down (or gone) is left where it stands
    for (const v of pol.chasers) if (v.deployed && !this.peds.some((o) => o.copCar === v && !o.dead && (o.down === 0 || o.task?.kind === 'board')) && v.crewOut) {
      v.setDriver(null); v.deployed = false; v.crewOut = false;
    }
    // chase over: police cars drive off / are taken away only where you can't see it happen
    pol.leaving = pol.leaving.filter((v) => {
      if (v.dead || v.driver === 'player' || pol.chasers.includes(v)) return false;
      if (v.deployed) return true;   // crew still walking back
      if (Math.hypot(v.x - pl.x, v.z - pl.z) > 45 && this.hiddenAt(v.x, v.z)) { this.traffic.remove(v); return false; }
      return true;
    });
    // first contact: the warning is heard before anything else happens
    // (and again the moment you become a threat: they shout before they shoot)
    const threatNow = shootMode && armed;
    if (near < 40 && pol.stars > 0 && (this.t - this.copWarnT > 25 || (threatNow && !this.copWarnedArmed))) {
      this.copWarnT = this.t; this.copWarnedArmed = threatNow;
      this.toast(armed ? 'Police: "Drop the weapon! Hands where we can see them!"' : 'Police: "Stop right there! Hands up!"', 3);
    }
    // arrest: an officer right next to you while you stand still on foot
    if (!pl.vehicle && near < 1.9 && Math.hypot(this.pvx, this.pvz) < 1.5 && this.bustedT < 0) {
      this.copBustT += dt;
      if (this.copBustT > 1.6) { this.copBustT = 0; return 'busted'; }
    } else this.copBustT = Math.max(0, this.copBustT - dt);
    return null;
  }

  /** The two officers get out of a stopped patrol car: door opens, they climb out, door shuts. */
  private deployCrew(v: Vehicle) {
    v.deployed = true;
    const seats: [string | null, boolean][] = [[v.driverDoor, true], [v.passengerDoor ?? v.driverDoor, false]];
    seats.forEach(([door, isDriver], i) => {
      this.duties.after(0.25 + i * (door === seats[0][0] ? 1.3 : 0.45) + Math.random() * 0.25, () => {
        if (v.dead || v.driver === 'player' || !v.deployed) return;
        Human.nextModel = (isDriver ? v.seatLook : this.cabin.riderLook(v, 'P')) ?? null;
        const p = new Ped();
        if (!p.placeAt(this.world, v.x, v.z)) return;
        p.dead = true;   // not in the world until out of the door
        p.cop = true; p.armed = true; p.brave = true; p.hp = 150; p.copCar = v; p.copDriver = isDriver;
        p.human.setDress('police'); p.job = 'Delhi Police'; p.name = p.name || 'Officer';
        p.copState = 'exit'; p.aimT = 0.7 + Math.random() * 0.9; p.burst = 0; p.shootCool = 0;
        // not a drill team: one stays at the car, the other takes a spot off to the side or walks up
        const r = Math.random();
        p.copRole = isDriver ? (r < 0.65 ? 'door' : 'flank') : r < 0.5 ? 'flank' : r < 0.8 ? 'advance' : 'door';
        p.known = false; p.spot = 0.2; p.raise = 0; p.holdOn = false; p.stress = Math.random() * 0.25; p.strafeT = 2 + Math.random() * 3;
        p.lastX = this.player.x; p.lastZ = this.player.z;
        if (isDriver) this.duties.after(0.4, () => { v.crewOut = true; });
        this.duties.alight(v, door, p, false, () => { p.copState = 'cover'; });
      });
    });
  }

  /** Where an officer takes cover at his car: the far side from the suspect, the driver by the front wheel and
      the partner by the back one; with the suspect off the nose or tail, behind that end instead. */
  private copCover(v: Vehicle, p: Ped) {
    const c = Math.cos(v.h), s = Math.sin(v.h), dx = p.lastX - v.x, dz = p.lastZ - v.z;
    const lx = dx * c + dz * s, lz = -dx * s + dz * c;   // suspect in the car's frame (x along it)
    const k = p.copDriver ? 1 : -1;
    let ox: number, oz: number;
    if (Math.abs(lx) / (v.halfL + 1) > Math.abs(lz) / (v.halfW + 1)) { ox = -Math.sign(lx) * (v.halfL + 0.8); oz = k * v.halfW * 0.6; }
    else { ox = k * v.halfL * 0.55; oz = -Math.sign(lz) * (v.halfW + 0.75); }
    return { x: v.x + ox * c - oz * s, z: v.z + ox * s + oz * c };
  }

  /** Armed NPC (police officer or a rich, strong type) holding a hostile stance: aims and shoots at the player. */
  private updateShooter(p: Ped, dt: number, d: number) {
    const pl = this.player;
    const hostile = p.angryT > 0 && p.down === 0 && this.downT < 0 && p.human.group.visible;
    if (!hostile) { if (p.gun) p.gun.visible = false; p.raise = 0; return; }
    if (!p.gun) {
      const gk = p.cop && this.police.stars >= 3 && Math.random() < 0.5 ? 'ak' : 'pistol';
      p.gun = npcGun(gk); p.gun.userData.kind = gk;
      p.gun.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
      this.scene.add(p.gun);
    }
    p.gun.visible = true;
    p.recoil *= Math.exp(-dt * 12);
    // officers aim where they last saw you (they don't know more than that); others at you
    const ax0 = p.cop ? p.lastX : pl.x, az0 = p.cop ? p.lastZ : pl.z;
    // the gun comes up from low ready (seen, not snapped), only once they know who they are pointing at; on the
    // radio, walking up to arrest or running it stays low
    const ready = !p.cop || (p.known && p.copState !== 'approach' && p.copState !== 'exit' && p.radioT <= 0);
    const rWant = ready && p.curSpd < 3 && !p.task ? 1 : 0.15;
    if (p.raise < 0.01) { const a = Math.random() * Math.PI * 2, e = 1.5 + Math.random() * 2; p.aimX = ax0 + Math.cos(a) * e; p.aimZ = az0 + Math.sin(a) * e; }
    p.raise = clamp(p.raise + clamp(rWant - p.raise, -dt * 3, dt * (2.2 - p.stress * 0.8)), 0.001, 1);
    // where the gun actually points follows the target with a human lag: a moving target is always a step ahead
    const lag = 1 - Math.exp(-dt * (p.cop ? 2.4 : 1.9) * (1 - p.stress * 0.35));
    p.aimX += (ax0 - p.aimX) * lag; p.aimZ += (az0 - p.aimZ) * lag;
    const ax = p.aimX, az = p.aimZ;
    const tgtY = pl.vehicle ? pl.vehicle.y + 1.0 : pl.y + 1.3;
    const root = p.human.real?.root;
    let rig = root ? this.pedRigs.get(p) : null;
    if (root && rig === undefined) { rig = findArms(root); this.pedRigs.set(p, rig); }
    p.human.group.updateMatrixWorld(true);
    const W = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3());
    const sh = rig ? W(rig.ua) : new THREE.Vector3(p.x, p.y + 1.4, p.z);
    const dir = new THREE.Vector3(ax - sh.x, tgtY - sh.y, az - sh.z).normalize();
    const right = new THREE.Vector3(-dir.z, 0, dir.x).normalize();
    // low ready until raised (walking up to arrest, on the radio); the kick of a shot pushes the hands back and up
    const low = (1 - p.raise) * 0.34;
    const hand = sh.clone().addScaledVector(dir, 0.5 - p.recoil * 0.06).addScaledVector(right, -0.1).add(new THREE.Vector3(0, p.recoil * 0.035 - low, 0));
    if (rig) {   // two-hand grip pointed at the player (one hand while on the radio: the other at the shoulder set)
      const down = new THREE.Vector3(0, -1, 0);
      armIK(rig.ua, rig.fa, rig.hand, hand, down.clone().addScaledVector(right, 0.9), 1);
      if (p.radioT > 0 && rig.lua && rig.lfa && rig.lhand) {
        const ls = W(rig.lua), rs = W(rig.ua);
        armIK(rig.lua, rig.lfa, rig.lhand, ls.clone().lerp(rs, 0.22).add(new THREE.Vector3(0, 0.05, 0)).addScaledVector(dir.clone().setY(0).normalize(), 0.1), down.clone().addScaledVector(right, -0.9), 1);
      } else if (rig.lua && rig.lfa && rig.lhand) armIK(rig.lua, rig.lfa, rig.lhand, hand.clone().addScaledVector(right, -0.04).addScaledVector(dir, -0.03), down.clone().addScaledVector(right, -0.6), 1);
      p.human.group.updateMatrixWorld(true);
      hand.copy(W(rig.hand));
    }
    const yaw = Math.atan2(dir.z, dir.x), pitch = -Math.asin(clamp(dir.y, -1, 1));
    p.gun.position.copy(hand).addScaledVector(dir, 0.07).add(new THREE.Vector3(0, 0.04, 0));
    p.gun.rotation.set(0, -yaw, -pitch - p.recoil * 0.25 - low * 1.2, 'YZX');
    // fire (an officer at one star with an unarmed suspect only arrests)
    p.shootCool -= dt;
    if (p.shootCool > 0 || d > 45 || (p.cop && !this.copThreat())) return;
    // never mid-move: still raising the gun, running, getting in / out, on the radio, not yet sure who it is
    if (p.raise < 0.95 || p.curSpd > 2.8 || p.task || p.radioT > 0 || (p.cop && !p.known)) return;
    if (p.cop) {
      // only at someone they can see, once they have had a moment to take aim; never while getting in / out,
      // walking up to arrest, or searching blind
      if (p.copState === 'exit' || p.copState === 'return' || p.copState === 'approach' || p.seeT < p.aimT) return;
    } else for (let s = 3; s < d - 1; s += 3) if (this.world.solidAt(p.x + (pl.x - p.x) * s / d, p.z + (pl.z - p.z) * s / d, 0)) { p.shootCool = 0.4; p.pushIn = 2.5; return; }   // no clear shot: move up
    // short bursts with pauses between, not a metronome
    if (p.burst <= 0) p.burst = (p.gun.userData.kind === 'ak' ? 3 : 2) + Math.floor(Math.random() * 2);
    p.burst--;
    p.shootCool = p.burst > 0 ? (p.gun.userData.kind === 'ak' ? 0.12 : 0.3) + Math.random() * 0.15 : (p.cop ? 1.3 : 1.6) + Math.random() * 1.4;
    // after a burst: now and then a longer pause, or a move to another spot, instead of firing on and on
    if (p.burst === 0 && p.cop && Math.random() < 0.3) { p.shootCool += 1 + Math.random() * 1.5; p.strafeT = 0; }
    // the shot goes where the gun points, spread by distance, the shooter's own movement, nerves and the kick of
    // the last shot still in the hands; it hits only if that lands on you (a moving target is aimed behind)
    const gauss = () => (Math.random() + Math.random() + Math.random() - 1.5) * 0.8;
    const sig = 0.18 + d * 0.02 * (1 + p.curSpd * 0.5 + p.stress * 1.1) * (p.cop ? 1 : 1.25) + p.recoil * 0.35;
    p.recoil = 1;
    const mz = p.gun.position.clone().addScaledVector(dir, 0.2);
    const tx = ax + gauss() * sig, tz = az + gauss() * sig, ty = tgtY + gauss() * sig * 0.6;
    const rad = pl.vehicle ? 1.25 : 0.42;
    const hit = Math.hypot(tx - pl.x, tz - pl.z) < rad && Math.abs(ty - tgtY) < (pl.vehicle ? 0.9 : 0.75);
    this.effects.muzzle(mz.x, mz.y, mz.z, dir.x, dir.y, dir.z, p.gun.userData.kind === 'ak' ? 'ak' : 'pistol');
    this.effects.tracer(mz.x, mz.y, mz.z, tx, ty, tz);
    p.firedAt = this.t;
    this.alarm(mz.x, mz.z);   // people around hear it too
    // the shot is heard from where it was fired: left / right, near / far, duller from behind
    const rd = this.relDir(mz.x, mz.y, mz.z);
    if (d < 140) this.sound.shot(p.gun.userData.kind === 'ak' ? 'ak' : 'pistol', Math.sin(rd.a) * 0.9, d, Math.cos(rd.a) < -0.2);
    // a car between you and the shooter, right by you, takes the bullet (cover works both ways)
    const shield = hit && !pl.vehicle ? this.traffic.vehicles.find((o) => {
      if (o.dead || o === p.copCar || Math.hypot(o.x - pl.x, o.z - pl.z) > o.halfL + 2.5) return false;
      const ex = pl.x - mz.x, ez = pl.z - mz.z, L = Math.hypot(ex, ez) || 1, t = ((o.x - mz.x) * ex + (o.z - mz.z) * ez) / L;
      return t > 0 && t < L - 0.4 && Math.abs((o.x - mz.x) * ez - (o.z - mz.z) * ex) / L < o.halfW + 0.2;
    }) : undefined;
    if (shield) {
      this.effects.impact(shield.x + (mz.x - shield.x) * 0.15, shield.y + 0.9, shield.z + (mz.z - shield.z) * 0.15);
      this.arsenal.damageVehicle(shield, 3);
      this.incoming(mz.x, mz.y, mz.z, false);
    } else if (hit) { if (pl.vehicle) this.arsenal.damageVehicle(pl.vehicle, 5); this.hurtPlayer(pl.vehicle ? 4 : 9, mz.x, mz.z, mz.y); }
    else {
      this.effects.impact(tx, Math.max(0.1, ty - 1), tz);
      this.incoming(mz.x, mz.y, mz.z, false);
      this.sound.whiz(Math.sin(rd.a) * 0.7);
    }
  }

  private pedRigs = new WeakMap<Ped, ArmRig | null>();
  /** Hands up when held at gunpoint, a swing when punching. */
  private posePed(p: Ped) {
    const up = p.surrenderT > 0, punch = p.angryT > 0 && p.hitCool > 0.6, cower = p.cowering && p.coverT > 0;
    if (!up && !punch && !cower) return;
    const root = p.human.real?.root; if (!root) return;
    let rig = this.pedRigs.get(p);
    if (rig === undefined) { rig = findArms(root); this.pedRigs.set(p, rig); }
    if (!rig) return;
    p.human.group.updateMatrixWorld(true);
    const W = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3());
    const fwd = new THREE.Vector3(Math.cos(p.h), 0, Math.sin(p.h)), right = new THREE.Vector3(-Math.sin(p.h), 0, Math.cos(p.h));
    const UP = new THREE.Vector3(0, 1, 0), down = UP.clone().negate();
    if (cower) {   // crouched behind cover, hands over the head
      p.human.body.rotation.z = -0.55;
      p.human.group.updateMatrixWorld(true);
      const head = W(rig.ua).lerp(W(rig.lua ?? rig.ua), 0.5).addScaledVector(UP, 0.16).addScaledVector(fwd, 0.12);
      armIK(rig.ua, rig.fa, rig.hand, head.clone().addScaledVector(right, 0.06), right.clone().addScaledVector(down, 0.2), 1);
      if (rig.lua && rig.lfa && rig.lhand) armIK(rig.lua, rig.lfa, rig.lhand, head.clone().addScaledVector(right, -0.06), right.clone().negate().addScaledVector(down, 0.2), 1);
    } else if (up) {
      armIK(rig.ua, rig.fa, rig.hand, W(rig.ua).addScaledVector(UP, 0.5).addScaledVector(right, 0.14).addScaledVector(fwd, 0.06), right.clone().addScaledVector(down, 0.4), 1);
      if (rig.lua && rig.lfa && rig.lhand) armIK(rig.lua, rig.lfa, rig.lhand, W(rig.lua).addScaledVector(UP, 0.5).addScaledVector(right, -0.14).addScaledVector(fwd, 0.06), right.clone().negate().addScaledVector(down, 0.4), 1);
    } else {
      const k = Math.sin(Math.min(1, (1 - p.hitCool) / 0.4) * Math.PI);
      armIK(rig.ua, rig.fa, rig.hand, W(rig.ua).addScaledVector(fwd, 0.62).addScaledVector(right, -0.12), down.clone().addScaledVector(right, 0.8), k);
    }
  }

  nearestVehicle(maxD: number): Vehicle | null {
    let best: Vehicle | null = null, bd = maxD;
    for (const v of this.traffic.vehicles) {
      if (v.dead || v.wrecked) continue;
      for (const c of v.circles()) {
        const d = Math.hypot(c.x - this.player.x, c.z - this.player.z) - c.r;
        if (d < bd) { bd = d; best = v; }
      }
    }
    return best;
  }

  enterVehicle(v: Vehicle, walkedIn = false) {
    this.pvx = 0; this.pvz = 0;
    this.exitWanted = false;
    const pl = this.player;
    if (v.occDead) {   // drag the body out onto the road
      const p = new Ped(), sx = -Math.sin(v.h) * 1.7, sz = Math.cos(v.h) * 1.7;
      if (p.placeAt(this.world, v.x + sx, v.z + sz)) {
        p.x = v.x + sx; p.z = v.z + sz; p.h = v.h;
        this.peds.push(p); this.scene.add(p.human.group);
        p.damage(9999, -Math.sin(v.h), Math.cos(v.h), 1);
        this.effects.pool(p.x, p.z, p.y);
      }
      v.occDead = false; v.occHp = 100; v.hornUntil = 0;
    }
    if (v.driver === 'ai' || v.driver === 'police') {
      // the driver gets pulled out and runs off
      const p = new Ped();
      p.x = v.x - Math.sin(v.h) * 2; p.z = v.z + Math.cos(v.h) * 2;
      if (p.placeAt(this.world, p.x, p.z)) {
        p.x = v.x - Math.sin(v.h) * 2; p.z = v.z + Math.cos(v.h) * 2;
        p.flee(v.x, v.z, Math.cos(v.h), Math.sin(v.h)); p.fleeT = 3;
        this.peds.push(p); this.scene.add(p.human.group);
      }
      if (v.type === 'police') this.crime(2, 'Stole a police car');
      else if (this.police.nearestCop(v.x, v.z) < 90) this.crime(1, 'Car jacking seen by police');
    }
    v.ai = null;
    this.police.chasers = this.police.chasers.filter((c) => c !== v);
    v.setDriver('player'); v.crewOut = false; v.deployed = false;
    pl.vehicle = v;
    // open the door, sit, shut it (after walking in, the door is already open: pull it shut)
    const door = walkedIn ? this.entryDoor : 'driver';
    if (!walkedIn) v.setDoor('driver', true);
    this.doorTimers.push({ v, t: this.t + (walkedIn ? 0.25 : 0.9), door });
    if (v.type !== 'heli') v.headMode = Math.max(v.headMode, this.night ? 1 : 0);
    this.hint('');
  }

  /** Walk to the nearest door (round the front or back if you are on the far side), then get in by it. */
  startBoarding(v: Vehicle) {
    const pl = this.player;
    this.pvx = 0; this.pvz = 0;
    if (cabin(v) && Math.hypot(v.vx, v.vz) <= 4) { this.startCabEntry(v); return; }
    if (v.type === 'heli' || Math.hypot(v.vx, v.vz) > 4) { this.enterVehicle(v); return; }   // no walk-up for these
    if (v.ai) { v.ai = null; v.vx = 0; v.vz = 0; v.speed = 0; v.w = 0; }   // the driver stops for you (or is about to be jacked)
    const door = v.nearestDoor(pl.x, pl.z);
    const via: { x: number; z: number }[] = [];
    // on the far side: go round the nearer end of the car first
    const c = Math.cos(v.h), sn = Math.sin(v.h);
    const lx = (pl.x - v.x) * c + (pl.z - v.z) * sn, lz = -(pl.x - v.x) * sn + (pl.z - v.z) * c;
    const dz = -(door.x - v.x) * sn + (door.z - v.z) * c;
    if (Math.sign(lz) !== Math.sign(dz) || Math.abs(lz) < Math.abs(dz) * 0.6) {
      const ex = Math.sign(lx || 1) * (v.spec.halfLen + 0.9), ez = Math.sign(dz) * Math.abs(dz);
      if (Math.abs(lz) < Math.abs(dz) * 0.6 && Math.sign(lz) === Math.sign(dz)) { /* beside the door already */ }
      else via.push({ x: v.x + ex * c - ez * sn, z: v.z + ex * sn + ez * c });
    }
    via.push({ x: door.x, z: door.z });
    this.boarding = { v, phase: 'walk', t: 0, via, fx: pl.x, fz: pl.z, fy: pl.y, fh: pl.h, door: door.key, ix: door.ix, iz: door.iz };
    this.entryDoor = door.key;
    this.hint('');
  }

  /** Step out: the door swings open, you climb out beside the car, the door shuts behind you. */
  startExit() {
    const pl = this.player, v = pl.vehicle!;
    if (cabin(v)) { this.startCabExit(v); return; }
    if (v.type === 'heli' || !v.hasDoors) { this.exitVehicle(); return; }
    v.setDoor('driver', true);
    // you appear in the door opening (half way from the seat to the door), stooped, and stand up outside
    const sp = v.driverSeat(), c = Math.cos(v.h), sn = Math.sin(v.h), d = v.driverDoorSpot(0.45);
    const sx = v.x + sp.x * c - sp.z * sn, sz = v.z + sp.x * sn + sp.z * c;
    this.boarding = { v, phase: 'out', t: 0, via: [d], fx: (sx + d.x) / 2, fz: (sz + d.z) / 2, fy: v.y - 0.4, fh: v.h };
  }

  private updateBoarding(dt: number) {
    const b = this.boarding!, pl = this.player, v = b.v, inp = this.input;
    b.t += dt;
    if (v.dead || v.wrecked || (b.phase !== 'out' && Math.hypot(v.vx, v.vz) > 6)) {   // it blew up / drove off
      this.boarding = null;
      if (pl.vehicle === v) this.exitVehicle();
      return;
    }
    const faceCar = Math.atan2(v.z - pl.z, v.x - pl.x);
    const ease = (t: number) => t * t * (3 - 2 * t);
    if (b.phase === 'walk') {
      // move keys cancel the walk-up
      const { f, r } = inp.axes();
      if (Math.hypot(f, r) > 0.5 && b.t > 0.2) { this.boarding = null; return; }
      const tgt = b.via[0];
      const dx = tgt.x - pl.x, dz = tgt.z - pl.z, d = Math.hypot(dx, dz);
      const spd = Math.min(d / Math.max(dt, 1e-3), d > 3 ? 4.2 : 2.4);   // jog up, slow to a walk near the door
      if (d > 0.12 && b.t < 4) {
        pl.x += (dx / d) * spd * dt; pl.z += (dz / d) * spd * dt;
        pl.h += clamp(angleDiff(pl.h, Math.atan2(dz, dx)), -9 * dt, 9 * dt);
        pl.speed = spd;
      } else if (b.via.length > 1) { b.via.shift(); }
      else { b.phase = 'open'; b.t = 0; pl.speed = 0; v.setDoor(b.door ?? 'driver', true); }
      pl.y = this.world.heightAt(pl.x, pl.z, pl.y);
      pl.human.animate(dt, pl.speed);
      return;
    }
    if (b.phase === 'open') {
      // turn to the opening, the door swings out
      pl.h += clamp(angleDiff(pl.h, faceCar), -8 * dt, 8 * dt);
      pl.human.animate(dt, 0);
      if (b.t > (v.hasDoors ? 0.5 : 0.15)) {
        b.t = 0;
        if (v.driver === 'ai' || v.driver === 'police' || v.occDead) { b.phase = 'pull'; this.pullDriverOut(v); }
        else b.phase = 'in';
        b.fx = pl.x; b.fz = pl.z; b.fy = pl.y; b.fh = pl.h;
      }
      return;
    }
    if (b.phase === 'pull') {   // yank the driver out onto the road
      pl.human.animate(dt, 0);
      if (b.t > 0.7) { b.phase = 'in'; b.t = 0; b.fx = pl.x; b.fz = pl.z; b.fy = pl.y; b.fh = pl.h; }
      return;
    }
    if (b.phase === 'in') {
      // duck in: turn to face forward, stoop and step into the door opening; then you are in the seat
      const D = v.hasDoors ? 0.7 : 0.4, k = ease(Math.min(1, b.t / D));
      // into the opening of the door you came to (follows the car if it got nudged)
      let sx: number, sz: number, m: number;
      if (b.ix !== undefined && b.iz !== undefined && b.door && b.door !== 'driver') {
        const nd = v.nearestDoor(b.ix, b.iz);
        sx = nd.ix; sz = nd.iz; m = Math.min(1, k * 1.6);
      } else {
        const sp = v.driverSeat(), c = Math.cos(v.h), sn = Math.sin(v.h);
        sx = v.x + sp.x * c - sp.z * sn; sz = v.z + sp.x * sn + sp.z * c;
        m = Math.min(1, k * 1.6) * 0.55;   // only into the opening: the seated driver takes over from there
      }
      pl.x = b.fx + (sx - b.fx) * m; pl.z = b.fz + (sz - b.fz) * m;
      pl.y = b.fy - 0.4 * k;
      pl.h = b.fh + angleDiff(b.fh, v.h) * Math.min(1, k * 1.4);
      pl.human.animate(dt, 0.5 * (1 - k));
      if (k >= 0.62) {
        this.boarding = null;
        this.enterVehicle(v, true);
      }
      return;
    }
    // out: the door is open, climb out to the side and stand up
    const D = 0.65, k = ease(Math.max(0, Math.min(1, (b.t - 0.3) / D)));
    if (b.t < 0.3) { pl.human.group.visible = false; return; }
    if (pl.vehicle === v) {   // leave the seat
      v.setDriver(null); v.rider.visible = false; pl.vehicle = null;
      v.headMode = this.night ? v.headMode : 0;
    }
    const tgt = b.via[0];
    pl.x = b.fx + (tgt.x - b.fx) * k; pl.z = b.fz + (tgt.z - b.fz) * k;
    const gy = this.world.heightAt(tgt.x, tgt.z, v.y);
    pl.y = b.fy + (gy - b.fy) * k + Math.sin(k * Math.PI) * 0.15;
    pl.h = b.fh + angleDiff(b.fh, Math.atan2(tgt.z - v.z, tgt.x - v.x)) * k;
    pl.human.animate(dt, 0.5 * k);
    if (k >= 1) {
      this.boarding = null;
      pl.speed = 0;
      this.doorTimers.push({ v, t: this.t + 0.35 });
      v.indicator = 0;
    }
  }

  /* ---------------- cars with a cabin: getting in and out (carseat.ts) ---------------- */
  /** someone at the wheel who has to come out first: a driver, or a dead one */
  private jackable(v: Vehicle) { return ((v.driver === 'ai' || v.driver === 'police') && !v.crewOut) || v.occDead; }

  /** Only the two front doors: the nearest one that can open (the other one if that is blocked). Never a rear seat. */
  private startCabEntry(v: Vehicle) {
    const pl = this.player;
    const ws = frontWays(v).filter((w) => this.cabin.free(v, w) || (w.driver && this.jackable(v)));
    const open = ws.filter((w) => wayClear(v, w));
    if (!open.length) { this.toast(ws.length ? 'Both front doors are blocked' : 'No way in from here'); return; }
    // nearest on foot: straight to a door on your side, further for one you have to walk round the car to
    const cost = (w: Way) => {
      const q = wayWorld(v, w, 'wait');
      return Math.hypot(q.x - pl.x, q.z - pl.z) + (approachPoint(v, w, pl.x, pl.z).last ? 0 : v.halfW * 2 + 1);
    };
    const way = open.sort((a, b) => cost(a) - cost(b))[0];
    if (v.ai) { v.ai = null; v.vx = 0; v.vz = 0; v.speed = 0; v.w = 0; }   // the driver stops for you (or is about to be jacked)
    this.cab = { v, way, phase: 'walk', t: 0, shuffle: !way.driver };
    this.entryDoor = way.key ?? 'driver';
    this.hint('');
  }

  /** Out by the driver's door; if that one can't open, slide across and out by the passenger's; else stay in. */
  private startCabExit(v: Vehicle) {
    const pl = this.player, ws = frontWays(v);
    const dw = ws.find((w) => w.driver), pw = ws.find((w) => !w.driver);
    let way: Way | null = null, shuffle = false;
    if (dw && wayClear(v, dw)) way = dw;
    else if (pw && this.cabin.free(v, pw) && wayClear(v, pw)) { way = pw; shuffle = true; }
    if (!way) { this.toast("Can't get out here: the doors are blocked"); return; }
    let h = v.releaseSeat();
    if (!h) { h = makeSitter(dw ?? way, true, Vehicle.playerModel); if (h) lookLike(h, pl.human.real?.root); }
    if (!h) { this.exitVehicle(); return; }
    v.setDriver(null); v.rider.visible = false; v.indicator = 0;
    v.headMode = this.night ? v.headMode : 0;
    pl.vehicle = null; this.cabHide = true; this.pvx = 0; this.pvz = 0;
    const fig = h, w = way;
    const ride = this.cabin.start(v, w, 'out', fig, { shuffle, done: (ok, r) => {
      v.group.remove(fig); v.seatHeld = false;
      const at = rideExit(r);
      pl.x = at.x; pl.z = at.z; pl.y = this.world.heightAt(at.x, at.z, v.y); pl.h = outward(v, w); pl.speed = 0;
      this.cabHide = false;
      if (this.cab?.v === v) { this.cab.phase = 'clear'; this.cab.t = 0; }
    } });
    this.cab = { v, way: w, phase: 'ride', t: 0, shuffle, ride };
  }

  private updateCab(dt: number) {
    const c = this.cab!, pl = this.player, v = c.v, inp = this.input;
    c.t += dt;
    if (c.phase !== 'ride' && c.phase !== 'clear' && (v.dead || v.wrecked || Math.hypot(v.vx, v.vz) > 4 || v.driver === 'player')) { this.cab = null; return; }
    const walkTo = (x: number, z: number, sp: number, faceEnd?: number) => {
      const dx = x - pl.x, dz = z - pl.z, d = Math.hypot(dx, dz), s = Math.min(sp, d / Math.max(dt, 1e-3));
      if (d > 0.03) { pl.x += (dx / d) * s * dt; pl.z += (dz / d) * s * dt; }
      const want = faceEnd !== undefined && d < 0.35 ? faceEnd : d > 0.03 ? Math.atan2(dz, dx) : pl.h;
      pl.h += clamp(angleDiff(pl.h, want), -8 * dt, 8 * dt);
      pl.speed = d > 0.03 ? s : 0;
      pl.y = this.world.heightAt(pl.x, pl.z, pl.y);
      pl.human.animate(dt, pl.speed);
      return d;
    };
    const w = c.way;
    switch (c.phase) {
      case 'walk': {
        // move keys cancel the walk-up
        const { f, r } = inp.axes();
        if (Math.hypot(f, r) > 0.5 && c.t > 0.25) { this.cab = null; return; }
        const a = approachPoint(v, w, pl.x, pl.z);
        const dd = Math.hypot(a.x - pl.x, a.z - pl.z);
        walkTo(a.x, a.z, dd > 3 ? 4.2 : 2.2);
        const q = { x: pl.x, z: pl.z };
        if (this.world.resolveCircle(q, 0.35, pl.y).hit) { pl.x = q.x; pl.z = q.z; }
        if ((a.last && dd < 0.12) || c.t > 9) { c.phase = 'open'; c.t = 0; if (w.key) v.setDoor(w.key, true); }
        return;
      }
      case 'open': {
        // pull the handle, the door swings open (it stops against anything in the way)
        const inn = wayWorld(v, w, 'in');
        pl.h += clamp(angleDiff(pl.h, Math.atan2(inn.z - pl.z, inn.x - pl.x)), -8 * dt, 8 * dt);
        pl.speed = 0; pl.human.animate(dt, 0);
        const ang = w.key ? v.doorAngle(w.key) : 1;
        if (ang > 0.72 || c.t > 1.6) {
          if (ang < 0.5) { this.cab = null; if (w.key) v.setDoor(w.key, false); this.toast('The door is blocked'); return; }
          c.t = 0;
          if (this.jackable(v)) { c.phase = 'jack'; this.jackDriver(c); } else c.phase = 'step';
        }
        return;
      }
      case 'jack':
        pl.speed = 0; pl.human.animate(dt, 0);
        if (c.jackDone) { c.phase = 'step'; c.t = 0; }
        return;
      case 'step': {
        // into the opening, turn round, back to the seat
        const inn = wayWorld(v, w, 'in'), out = outward(v, w);
        const d = walkTo(inn.x, inn.z, 1.0, out);
        if ((d < 0.05 && Math.abs(angleDiff(pl.h, out)) < 0.2) || c.t > 2.2) {
          const h = makeSitter(w, true, Vehicle.playerModel);
          if (!h) { this.cab = null; this.enterVehicle(v, true); return; }
          lookLike(h, pl.human.real?.root);
          v.seatHeld = true; this.cabHide = true;
          c.phase = 'ride'; c.t = 0;
          c.ride = this.cabin.start(v, w, 'in', h, { shuffle: c.shuffle, done: (ok, r) => {
            this.cabHide = false; this.cab = null;
            if (!ok) {   // the car went: back on foot beside it
              v.group.remove(h); v.seatHeld = false;
              const at = rideExit(r); pl.x = at.x; pl.z = at.z; pl.y = this.world.heightAt(at.x, at.z, pl.y); pl.h = outward(v, w);
              return;
            }
            v.takeSeat(h, true);
            this.enterVehicle(v, true);
          } });
        }
        return;
      }
      case 'ride': {
        // the seated figure is you: the camera follows its hips
        const r = c.ride;
        if (r) { const q = v.toWorld(r.x, r.z); pl.x = q.x; pl.z = q.z; pl.h = v.h - r.yaw; }
        pl.y = v.y; pl.speed = 0;
        return;
      }
      case 'clear': {
        // a step out of the door's way, then it is pushed shut
        const cl = wayWorld(v, w, 'clear');
        const d = walkTo(cl.x, cl.z, 1.3);
        if (d < 0.1 || c.t > 1.8) {
          if (w.key) this.doorTimers.push({ v, t: this.t + 0.15, door: w.key });
          this.cab = null; pl.speed = 0;
        }
        return;
      }
    }
  }

  /**
   * Whoever is at the wheel comes out before you get in: through the door you opened, or (you are at the passenger's
   * door) out of their own door if it opens, else dragged across the seats to yours. A dead driver is pulled out.
   */
  private jackDriver(c: NonNullable<Game['cab']>) {
    const v = c.v, pl = this.player, dw = frontWays(v).find((w) => w.driver);
    let way = c.way, shuffle = false;
    if (!way.driver) { if (dw && wayClear(v, dw)) way = dw; else shuffle = true; }
    const dead = v.occDead;
    if (v.type === 'police' && !dead) this.crime(2, 'Stole a police car');
    else if (!dead && this.police.nearestCop(v.x, v.z) < 90) this.crime(1, 'Car jacking seen by police');
    let h = v.releaseSeat();
    const look = (h?.userData.look as string | undefined) ?? v.seatLook;
    if (!h && dw) { h = makeSitter(dw, false, look); if (h) lookLike(h, null, v.crewDress); }
    const dress = v.crewDress;
    v.setDriver(null); v.occDead = false; v.occHp = 100; v.hornUntil = 0;
    if (!h) { v.seatHeld = false; c.jackDone = true; return; }
    if (way.key && way !== c.way) v.setDoor(way.key, true);
    const fig = h, w = way;
    this.cabin.start(v, w, 'out', fig, { shuffle, pace: dead ? 1.3 : 1.6, done: () => {
      v.group.remove(fig); v.seatHeld = false;
      const at = wayWorld(v, w, 'in');
      Human.nextModel = (fig.userData.look as string | undefined) ?? null;
      const p = new Ped();
      if (p.placeAt(this.world, at.x, at.z)) {
        p.x = at.x; p.z = at.z; p.h = outward(v, w);
        if (dress) p.human.setDress(dress);
        this.peds.push(p); this.scene.add(p.human.group); p.sync();
        if (dead) { p.damage(9999, Math.cos(p.h), Math.sin(p.h), 1); this.effects.pool(p.x, p.z, p.y); }
        else { p.flee(pl.x, pl.z, Math.cos(p.h), Math.sin(p.h)); p.fleeT = 3; }
      }
      if (w.key && w !== c.way) this.doorTimers.push({ v, t: this.t + 0.6, door: w.key });
      c.jackDone = true;
    } });
  }

  /** A patrol car's second officer sits beside the driver (seen through the glass): the one who gets out later. */
  private crewFigures() {
    const cam = this.camera.position;
    for (const v of this.traffic.vehicles) {
      if (v.type !== 'police' || v.dead || !(v.driver === 'police' || v.driver === 'ai') || v.deployed || v.crewOut || !cabin(v)) continue;
      if (this.cabin.hasRider(v, 'P') || this.cabin.busy(v, 'P')) continue;
      // seated only where nobody is looking (out of sight, or further than passengers are drawn): never pops in
      const d = Math.hypot(v.x - cam.x, v.z - cam.z);
      if (d > 220 || (d < 58 && !this.hiddenAt(v.x, v.z))) continue;
      const w = frontWays(v).find((q) => !q.driver);
      if (!w) continue;
      const h = makeSitter(w, false);
      if (!h) continue;
      lookLike(h, null, 'police');
      h.position.set(w.seat.x, 0, w.seat.z);
      v.group.add(h);
      this.cabin.seatRider(v, 'P', h);
    }
  }

  /** The driver is dragged out and runs off (or a dead one is dumped on the road). */
  private pullDriverOut(v: Vehicle) {
    if (v.occDead) {
      const p = new Ped(), sx = -Math.sin(v.h) * 1.7, sz = Math.cos(v.h) * 1.7;
      if (p.placeAt(this.world, v.x + sx, v.z + sz)) {
        p.x = v.x + sx; p.z = v.z + sz; p.h = v.h;
        this.peds.push(p); this.scene.add(p.human.group);
        p.damage(9999, -Math.sin(v.h), Math.cos(v.h), 1);
        this.effects.pool(p.x, p.z, p.y);
      }
      v.occDead = false; v.occHp = 100; v.hornUntil = 0;
      return;
    }
    const door = v.driverDoorSpot(1.4);
    const p = new Ped();
    if (p.placeAt(this.world, door.x, door.z)) {
      p.x = door.x; p.z = door.z;
      p.flee(v.x, v.z, Math.cos(v.h), Math.sin(v.h)); p.fleeT = 3;
      this.peds.push(p); this.scene.add(p.human.group);
    }
    if (v.type === 'police') this.crime(2, 'Stole a police car');
    else if (this.police.nearestCop(v.x, v.z) < 90) this.crime(1, 'Car jacking seen by police');
    v.setDriver(null);
  }

  /* ---------------- jumping out of the helicopter ----------------
     Free fall for a moment (body flat, arms out), the canopy opens by itself after ~1.6 s or lower than 60 m (or press
     SPACE / E / FIRE to open it early), then it glides: W = faster and steeper, S = flare (slow, flat), A / D = turn.
     Landing under the canopy is a few running steps; hitting the ground without it is fatal. */
  private chute: { phase: 'fall' | 'open'; t: number; vx: number; vy: number; vz: number; k: number; bank: number } | null = null;
  private chuteMesh: Parachute | null = null;
  private bailOut(v: Vehicle) {
    const pl = this.player;
    v.setDriver(null); v.rider.visible = false;
    pl.vehicle = null;
    // step off the skid on the left, falling with the helicopter's speed
    const sx = Math.sin(v.h) * 1.6, sz = -Math.cos(v.h) * 1.6;
    pl.x = v.x + sx; pl.z = v.z + sz; pl.y = v.y - 0.3; pl.h = v.h;
    this.chute = { phase: 'fall', t: 0, vx: v.vx, vy: Math.min(0, v.vy), vz: v.vz, k: 0, bank: 0 };
    pl.human.group.visible = true;
    this.arsenal.select(null, true);
    if (!this.chuteMesh) { this.chuteMesh = new Parachute(); this.scene.add(this.chuteMesh.group); }
    this.banner('JUMP!', 1, true);
  }
  private updateChute(dt: number) {
    const c = this.chute!, pl = this.player, inp = this.input, m = this.chuteMesh!;
    c.t += dt;
    const { f, r } = inp.axes();
    const ground = Math.max(this.world.heightAt(pl.x, pl.z, pl.y), this.world.roofAt(pl.x, pl.z, pl.y));
    const alt = pl.y - ground;
    const g = 9.8;
    if (c.phase === 'fall') {
      // free fall: drag gives ~55 m/s terminal speed; you can track a little with W A S D (camera direction)
      c.vy -= g * dt; c.vy -= c.vy * Math.abs(c.vy) * 0.0032 * dt;
      const fx = Math.cos(this.camYaw), fz = Math.sin(this.camYaw);
      c.vx += (f * fx - r * fz) * 4 * dt - c.vx * 0.25 * dt; c.vz += (f * fz + r * fx) * 4 * dt - c.vz * 0.25 * dt;
      if (Math.hypot(c.vx, c.vz) > 0.5) pl.h += angleDiff(pl.h, Math.atan2(c.vz, c.vx)) * Math.min(1, dt * 2);
      pl.human.group.rotation.z = -1.25 * Math.min(1, c.t * 2);   // flat, face down
      const pull = inp.hit('enter') || inp.brake || inp.tapped('mouse0');
      if ((c.t > 1.6 || alt < 60 || pull) && alt > 3) { c.phase = 'open'; c.k = 0; this.sound.beep(300, 0.08); }
    } else {
      c.k = Math.min(1, c.k + dt / 0.9);
      // canopy: glide forward along the heading; W dives (faster, steeper), S flares (slower, flatter)
      const fwd = 7 + f * 3.5, sink = f >= 0 ? 4.6 + f * 1.6 : 4.6 + f * 3;   // flare: ~1.6 m/s down
      const turn = r * 0.9;
      pl.h += turn * dt;
      c.bank += (turn * 0.35 - c.bank) * Math.min(1, dt * 3);
      const want = { x: Math.cos(pl.h) * fwd, y: -sink, z: Math.sin(pl.h) * fwd };
      const kk = Math.min(1, dt * (c.k < 1 ? 2.2 : 1.6));   // opening shock: the fall is caught over about a second
      c.vx += (want.x - c.vx) * kk; c.vy += (want.y - c.vy) * kk; c.vz += (want.z - c.vz) * kk;
      pl.human.group.rotation.z += (0 - pl.human.group.rotation.z) * Math.min(1, dt * 5);   // hanging upright
    }
    pl.x += c.vx * dt; pl.y += c.vy * dt; pl.z += c.vz * dt;
    // buildings and trees: slide off them
    const p = { x: pl.x, z: pl.z };
    if (this.world.resolveCircleAt(p, 0.4, pl.y + 0.5).hit) { pl.x = p.x; pl.z = p.z; c.vx *= 0.5; c.vz *= 0.5; }
    pl.speed = Math.hypot(c.vx, c.vz);
    pl.human.group.position.set(pl.x, pl.y, pl.z);
    pl.human.group.rotation.y = -pl.h;
    pl.human.animate(dt, 0);
    m.setOpen(c.phase === 'open' ? c.k : 0);
    m.place(pl.x, pl.y, pl.z, pl.h, c.bank);
    const gNow = Math.max(this.world.heightAt(pl.x, pl.z, pl.y), this.world.roofAt(pl.x, pl.z, pl.y));
    this.hint(c.phase === 'fall' ? `${inp.touchMode ? 'ENTER' : 'SPACE'} — open the parachute` : `ALT ${Math.max(0, Math.round(pl.y - gNow))} m · ${inp.touchMode ? 'stick: speed and turn' : 'W / S speed · A / D turn'}`);
    if (pl.y <= gNow) {
      pl.y = gNow;
      const hard = -c.vy;
      this.chute = null; m.hide();
      pl.human.group.rotation.z = 0;
      if (c.phase === 'fall' || hard > 9) {   // no canopy: fatal
        this.hurtPlayer(500, pl.x, pl.z);
      } else {                                // touch down and run it out
        this.pvx = c.vx * 0.6; this.pvz = c.vz * 0.6;
        this.hint('');
      }
    }
  }

  exitVehicle() {
    const pl = this.player, v = pl.vehicle!;
    v.setDriver(null);
    v.rider.visible = false;
    const side = v.spec.radius + 1.0;
    for (const s of [1, -1]) {
      const x = v.x + Math.sin(v.h) * side * s, z = v.z - Math.cos(v.h) * side * s;
      if (!this.world.solidAt(x, z, 0.4)) { pl.x = x; pl.z = z; break; }
    }
    pl.vehicle = null;
    pl.speed = 0;
    v.setDoor('driver', true);
    this.doorTimers.push({ v, t: this.t + 1.3 });
    v.indicator = 0;
  }

  /**
   * Tyres: black streaks and white smoke when they slide, spin or lock; ruts and dust on grass.
   * Rear tyres mark in a drift / burnout, all four under hard braking, the fronts when the car ploughs on.
   */
  private tyreEffects(v: Vehicle, dt: number) {
    const sp = Math.hypot(v.vx, v.vz);
    const spots = sp > 0.5 && !v.airborne && !v.flipped ? v.wheelSpots() : [];
    const fx = sp > 0.1 ? v.vx / sp : Math.cos(v.h), fz = sp > 0.1 ? v.vz / sp : Math.sin(v.h);
    const grass = v.surface === 'grass';
    const hardBrake = v.braking && v.accLong < -6 && sp > 6;
    const rearSlide = v.slip > 0.25 || v.wheelspin;
    const y = v.y;
    const w = v.type === 'bus' || v.type === 'truck' ? 0.32 : v.type === 'bike' ? 0.14 : 0.24;
    for (let i = 0; i < 4; i++) {
      const key = v.uid + ':' + i, s = spots[i];
      let a = 0;
      if (s) {
        if (!s.front && rearSlide) a = Math.max(0.35, v.slip);
        if (s.front && v.slip > 0.6 && !v.wheelspin) a = 0.45;
        if (hardBrake) a = Math.max(a, 0.45);
        if (grass && sp > 2) a = Math.max(a, 0.5);
        if (v.flatCount && sp > 3) a = Math.max(a, 0.3);
      }
      if (a <= 0) { this.skids.lift(key); continue; }
      this.skids.mark(key, s!.x, y, s!.z, fx, fz, w, a, grass);
      // smoke from rubber on tarmac, dust and turf on grass
      if (grass) { if (Math.random() < dt * (sp > 6 || rearSlide ? 14 : 4)) this.effects?.dust(s!.x, y + 0.15, s!.z, v.vx, v.vz); }
      else if ((rearSlide && !s!.front) || hardBrake) {
        if (Math.random() < dt * (12 + 30 * v.slip)) this.effects?.tyreSmoke(s!.x, y + 0.2, s!.z, v.vx, v.vz);
      }
    }
  }

  /** Lamps, doors shutting, damaged engines smoking, rotor wash, the player's headlight beams. */
  private vehicleExtras(dt: number) {
    for (let i = this.doorTimers.length - 1; i >= 0; i--) {
      const d = this.doorTimers[i];
      if (this.t < d.t) continue;
      if (!d.v.dead) { d.v.setDoor(d.door ?? 'driver', false); if (d.door && d.door !== 'driver') d.v.setDoor('driver', false); }
      this.doorTimers.splice(i, 1);
    }
    const cam = this.camera.position;
    for (const v of this.traffic.vehicles) {
      if (v.dead || v.wrecked || Math.abs(v.x - cam.x) > 120 || Math.abs(v.z - cam.z) > 120) continue;
      // steam, then smoke, from a smashed engine (or a hurt helicopter)
      // (cars: smoke and fire follow the crash count, in weapons.updateVehicles; a hurt helicopter smokes here)
      const e = v.type === 'heli' ? v.engineDmg : 0;
      if (e > 0 && Math.random() < dt * (3 + e * 9)) {
        const L = v.type === 'heli' ? 0.5 : v.spec.halfLen * 0.72;
        this.effects?.smoke(v.x + Math.cos(v.h) * L, v.y + (v.type === 'heli' ? 2.6 : 1.0), v.z + Math.sin(v.h) * L, e > 0.5, false);
      }
      if (v.type !== 'heli') this.tyreEffects(v, dt);
      // rotor wash kicks dust off the ground
      if (v.type === 'heli' && v.rpm > 0.6) {
        const alt = v.y - this.world.heightAt(v.x, v.z, v.y);
        if (alt < 14 && Math.random() < dt * 22 * (1 - alt / 14)) {
          const a = Math.random() * Math.PI * 2, rr = 4 + Math.random() * 5;
          this.effects?.tyreSmoke(v.x + Math.cos(a) * rr, v.y - alt + 0.2, v.z + Math.sin(a) * rr, Math.cos(a) * 6, Math.sin(a) * 6);
        }
      }
    }
    // the player's headlamp beams
    const v = this.player.vehicle;
    const lamps = v && v.type !== 'heli' ? (v.group.children[0]?.userData.lamps as { head: number[][] } | undefined) : undefined;
    const on = !!(v && lamps && v.headMode > 0 && v.headlightsWork > 0 && !v.wrecked);
    this.headSpots.forEach((L, i) => {
      if (!on) { L.intensity = 0; return; }
      const p = lamps!.head[i] ?? lamps!.head[0];
      const lp = new THREE.Vector3(p[0] + 0.1, p[1], p[2]).applyMatrix4(v!.group.matrixWorld);
      const tp = new THREE.Vector3(p[0] + 30, p[1] - (v!.headMode === 2 ? 0.6 : 2.4), p[2] * 1.6).applyMatrix4(v!.group.matrixWorld);
      L.position.copy(lp); L.target.position.copy(tp); L.target.updateMatrixWorld();
      L.intensity = (v!.headMode === 2 ? 900 : 380) * (v!.headlightsWork >= 2 || i === 0 ? 1 : 0);
      L.angle = v!.headMode === 2 ? 0.34 : 0.5;
    });
  }

  /** Day / night (N in a vehicle, or on foot): the lamps matter at night. */
  setNight(on: boolean) {
    this.night = on;
    Vehicle.night = on;
    const sc = this.scene;
    if (on) {
      sc.background = new THREE.Color(0x0b1220);
      sc.environmentIntensity = 0.12;
      (sc.fog as THREE.Fog).color.setHex(0x0d1522);
      this.sun.intensity = 0.25; this.sun.color.setHex(0x9fb4ff);
      if (this.hemi) this.hemi.intensity = 0.12;
    } else {
      sc.background = this.skyBg ?? new THREE.Color(DAYLIGHT.fog);
      sc.environmentIntensity = DAYLIGHT.env;
      (sc.fog as THREE.Fog).color.setHex(DAYLIGHT.fog);
      this.sun.intensity = DAYLIGHT.sunI; this.sun.color.setHex(DAYLIGHT.sun);
      if (this.hemi) this.hemi.intensity = DAYLIGHT.hemi;
    }
    this.toast(on ? 'Night' : 'Day');
  }

  /* ------------------------------------------------------------ weapons */

  private buildWeaponUi() {
    const mk = (id: string, html = '') => { const e = document.createElement('div'); e.id = id; e.innerHTML = html; document.body.appendChild(e); this.ui[id] = e; return e; };
    mk('xhair', '<i></i><i></i><i></i><i></i><b></b>');
    mk('scope');
    mk('hurt');
    const dd = mk('dmgdir', '<i><b></b></i>'.repeat(6));
    this.dmgArcs = Array.from(dd.children).map((el) => ({ el: el as HTMLElement, x: 0, y: 0, z: 0, t0: -99, dur: 1, hit: false }));
    // top right: a picture of the weapon in your hands, its name and the ammo
    mk('wpanel', `<img id="wicon" alt="" src="${this.assetBase}/assets/icons/hud/fists.png"><div id="wname">Fists</div><div id="wammo"></div>`);
    // weapon wheel (hold T / Tab, phone: WEAPON, controller: LB): eight groups round a dark glass ring
    const N = WHEEL_CATS.length, R1 = 97, R0 = 47, gap = 0.009;
    const pt = (r: number, a: number) => `${(Math.cos(a) * r).toFixed(2)} ${(Math.sin(a) * r).toFixed(2)}`;
    const wedge = (i: number, r1: number, r0: number, g: number) => {
      const a0 = ((i - 0.5) / N) * Math.PI * 2 - Math.PI / 2 + g, a1 = ((i + 0.5) / N) * Math.PI * 2 - Math.PI / 2 - g;
      return `M${pt(r1, a0)} A${r1} ${r1} 0 0 1 ${pt(r1, a1)} L${pt(r0, a1)} A${r0} ${r0} 0 0 0 ${pt(r0, a0)} Z`;
    };
    const arc = (i: number, r: number, g: number) => {
      const a0 = ((i - 0.5) / N) * Math.PI * 2 - Math.PI / 2 + g, a1 = ((i + 0.5) / N) * Math.PI * 2 - Math.PI / 2 - g;
      return `M${pt(r, a0)} A${r} ${r} 0 0 1 ${pt(r, a1)}`;
    };
    const segs = WHEEL_CATS.map((_, i) => `<path class="seg" data-i="${i}" d="${wedge(i, R1, R0, gap)}"/>`).join('');
    const svg = `<svg viewBox="-100 -100 200 200"><defs>
        <radialGradient id="wwHl" cx="0" cy="0" r="100" gradientUnits="userSpaceOnUse"><stop offset="0.45" stop-color="#fff" stop-opacity="0.04"/><stop offset="1" stop-color="#fff" stop-opacity="0.2"/></radialGradient>
        <radialGradient id="wwBase" cx="0" cy="0" r="100" gradientUnits="userSpaceOnUse"><stop offset="0.45" stop-color="#0d1014" stop-opacity="0.5"/><stop offset="1" stop-color="#151a20" stop-opacity="0.62"/></radialGradient>
      </defs>
      <circle class="base" r="${(R1 + R0) / 2}" fill="none" stroke="url(#wwBase)" stroke-width="${R1 - R0}"/>
      ${segs}
      <circle class="edge" r="${R1 + 0.6}" fill="none"/><circle class="edge in" r="${R0 - 0.6}" fill="none"/>
      <g class="hl"><path d="${wedge(0, R1, R0, gap)}" fill="url(#wwHl)"/><path class="acc" d="${arc(0, R1 - 1.6, gap + 0.01)}"/><path class="acc2" d="${arc(0, R0 + 1.4, gap + 0.05)}"/></g>
    </svg>`;
    const slots = WHEEL_CATS.map((c, i) => {
      const a = (i / N) * Math.PI * 2 - Math.PI / 2, x = 50 + Math.cos(a) * 36, y = 50 + Math.sin(a) * 36;
      const dots = c.items.length > 1 ? `<span class="dots">${c.items.map(() => '<i></i>').join('')}</span>` : '';
      return `<div class="slot" data-i="${i}" style="left:${x.toFixed(2)}%;top:${y.toFixed(2)}%"><img alt=""><span class="am"></span>${dots}</div>`;
    }).join('');
    const stats = ['Damage', 'Fire rate', 'Range', 'Accuracy'].map((n) => `<div><span>${n}</span><i><b></b></i></div>`).join('');
    const wh = mk('wwheel', `<div class="ring"><div class="glass"></div>${svg}${slots}`
      + `<div class="mid"><div class="cat"></div><div class="nmrow"><button class="cy" data-cy="-1" aria-label="Previous">‹</button><div class="nm"></div><button class="cy" data-cy="1" aria-label="Next">›</button></div>`
      + `<div class="ammo"><div class="big"></div><div class="sub"></div></div><div class="stats">${stats}</div></div></div><div class="hint"></div>`);
    wh.classList.add('hidden');
    // finger / free cursor: point at a group to light it up, tap / click it to take it; outside = no change
    const idx = (e: Event) => {
      const t = e.target as Element;
      if (t.closest?.('.mid')) return -3;   // the middle: nothing (the arrows handle themselves)
      const s = t.closest?.('[data-i]') as HTMLElement | null; return s ? Number(s.dataset.i) : -1;
    };
    wh.addEventListener('pointermove', (e) => { const i = idx(e); if (i >= 0 && this.wheelOn && !this.input.touchMode) this.wheelCat = i; });
    wh.addEventListener('pointerdown', (e) => {
      if (!this.wheelOn) return;
      e.preventDefault(); e.stopPropagation();
      const cy = (e.target as Element).closest?.('[data-cy]') as HTMLElement | null;
      if (cy) { this.wheelCycle += Number(cy.dataset.cy); return; }
      const i = idx(e); if (i !== -3) this.wheelTapped = i;
    });
    // bottom left, under the map: health + vehicle condition
    mk('bars', '<div class="bar hp"><b></b><em>HEALTH</em></div><div class="bar veh"><b></b><em>VEHICLE</em></div>');
    // always-on controls guide (right side, changes with what you are doing). G hides it.
    mk('guide');
  }

  private guideMode = '';
  private updateHud() {
    const ars = this.arsenal, pl = this.player, v = pl.vehicle, ui = this.ui;
    const id = ars.target;
    document.getElementById('wname')!.textContent = id ? WEAPONS[id].name : 'Fists';   // the vehicle is named once, in the speed box
    const icon = document.getElementById('wicon') as HTMLImageElement;
    if (icon.dataset.id !== (id ?? '')) { icon.dataset.id = id ?? ''; icon.src = `${this.assetBase}/assets/icons/hud/${id ?? 'fists'}.png`; }
    const ammo = document.getElementById('wammo')!;
    const lockLeft = Math.ceil(this.weaponLockUntil - this.t);
    ammo.textContent = id ? (ars.reloadT > 0 ? (id === 'grenade' ? 'GETTING GRENADE…' : id === 'sticky' ? 'GETTING BOMBS…' : id === 'shotgun' ? `${ars.ammo[id]} / ∞ · LOADING` : 'CHANGING MAG…')
        : id === 'sticky' ? `${ars.ammo[id]} · ${ars.stickyCount} placed · K = BOOM` : id === 'sniper' && this.input.aimHeld ? `${ars.ammo[id]} / ∞ · ZOOM ${Math.round(11 / ars.scopeFov * 4)}×` : `${ars.ammo[id]} / ∞`)
      : lockLeft > 0 ? `WEAPONS BACK IN ${Math.floor(lockLeft / 60)}:${String(lockLeft % 60).padStart(2, '0')}` : '';
    ammo.classList.toggle('low', !!id && ars.ammo[id] <= Math.ceil(WEAPONS[id].mag * 0.2));
    const hp = ui.bars.querySelector('.hp') as HTMLElement, vb = ui.bars.querySelector('.veh') as HTMLElement;
    (hp.firstChild as HTMLElement).style.width = `${clamp(this.playerHp, 0, 100)}%`;
    (hp.lastChild as HTMLElement).textContent = `HEALTH ${Math.max(0, Math.round(this.playerHp))}`;
    hp.classList.toggle('low', this.playerHp < 35);
    vb.classList.toggle('hidden', !v);
    if (v) {
      // condition: the worse of gunfire damage and crash count (21st crash = blast)
      const crashLeft = v.type === 'heli' ? 1 : 1 - v.crashes / (Vehicle.CRASH.blast + 1);
      const k = clamp(Math.min(v.hp / v.maxHp, crashLeft), 0, 1);
      const st = v.crashStage;
      (vb.firstChild as HTMLElement).style.width = `${k * 100}%`;
      (vb.lastChild as HTMLElement).textContent = `${v.type === 'heli' ? 'HELICOPTER' : v.type === 'bike' ? 'BIKE' : 'VEHICLE'} ${Math.round(k * 100)}%${st === 3 ? ' · ON FIRE' : st === 2 ? ' · SMOKING' : ''}`;
      vb.classList.toggle('low', k < 0.3);
    }
    if (this.input.tapped('g')) ui.guide.classList.toggle('hidden');
    const mode = this.input.touchMode ? 'touch' : v ? (v.type === 'heli' ? 'heli' : 'drive') : id ? `gun-${id}` : 'foot';
    if (mode !== this.guideMode) {
      this.guideMode = mode;
      const row = (k: string, t: string) => `<div><kbd>${k}</kbd><span>${t}</span></div>`;
      const common = row('T / TAB', 'Weapon wheel (hold, point, let go)') + row('1 – 9', 'Quick pick (5 twice: sticky bomb)') + row('0 / Q', 'Fists / next weapon (or scroll)');
      ui.guide.innerHTML = mode === 'touch' ? '' : mode === 'heli'
        ? row('SPACE', 'Climb') + row('SHIFT', 'Descend') + row('W / S', 'Nose down (forward) / up') + row('A / D', 'Turn') + row('N', 'Day / night') + row('E', 'Get out · in the air: jump (parachute)') + row('C', 'Camera view (3)') + row('G', 'Hide this guide')
        : mode === 'drive'
        ? row('W / S', 'Gas / brake, reverse') + row('A / D', 'Steer') + row('SPACE', 'Handbrake · drift') + row('L', 'Lights: off / on / full beam') + row('Z / X / B', 'Indicator left / right / hazards') + row('O / I', 'Driver door / all doors') + row('N', 'Day / night') + row('H', 'Horn') + row('V (hold)', 'Look behind') + row('K', 'Set off sticky bombs') + row('E', 'Get out') + row('C', 'Camera view (3)') + row('G', 'Hide this guide')
        : mode === 'foot'
          ? row('W A S D', 'Move (camera direction)') + row('SHIFT', 'Sprint') + row('ALT', 'Walk (hold)') + row('E', 'Get in vehicle') + row('Y', 'Play as the person next to you') + row('MOUSE', 'Look around') + common + row('ESC', 'Pause') + row('G', 'Hide this guide')
          : mode === 'gun-grenade' || mode === 'gun-sticky' ? row('RIGHT MB', 'Show throw arc (hold)') + row('LEFT MB', mode === 'gun-sticky' ? 'Throw sticky bomb' : 'Throw grenade') + (mode === 'gun-sticky' ? row('K', 'Set off sticky bombs') : '') + row('SHIFT', 'Sprint') + common + row('E', 'Get in vehicle') + row('G', 'Hide this guide')
          : mode === 'gun-sniper' ? row('RIGHT MB', 'Scope (hold)') + row('SCROLL / + −', 'Zoom in / out (scoped)') + row('LEFT MB', 'Shoot') + row('R', 'Change magazine') + common + row('G', 'Hide this guide')
          : row('RIGHT MB', 'Aim (hold)') + row('LEFT MB', 'Shoot') + row('R', 'Change magazine') + row('SHIFT', 'Sprint') + common + row('E', 'Get in vehicle') + row('G', 'Hide this guide');
      ui.guide.classList.toggle('touch', mode === 'touch');
    }
  }

  private updateWeapons(dt: number) {
    const inp = this.input, pl = this.player, ars = this.arsenal;
    pl.human.group.position.set(pl.x, pl.y, pl.z);
    pl.human.group.rotation.y = -pl.h;
    const onFoot = !pl.vehicle && this.downT < 0 && this.bustedT < 0;
    if (onFoot) {
      // after dying or being arrested your weapons are gone for a while (see respawn)
      const locked = this.t < this.weaponLockUntil;
      // number keys (5 twice = sticky bomb), Q = next, mouse wheel = next / previous (zooms the sniper scope instead)
      if (!locked) for (const id of ORDER) {
        if (id === 'sticky' || !inp.tapped(WEAPONS[id].key)) continue;
        const t = ars.target;
        ars.select(id === 'grenade' && t === 'grenade' ? 'sticky' : id === 'grenade' && t === 'sticky' ? 'grenade' : id);
      }
      if (inp.tapped('q') && !locked && !this.wheelOn) ars.cycle(1);
      const scoping = ars.current === 'sniper' && inp.aimHeld;
      if (scoping) {
        const z = inp.wheel + (inp.keys.has('-') ? 0.12 : 0) - (inp.keys.has('+') ? 0.12 : 0);
        if (z) ars.scopeFov = clamp(ars.scopeFov * Math.pow(1.2, z), 3.5, 32);
      } else if (inp.wheel && !locked && !this.wheelOn) ars.cycle(Math.sign(inp.wheel));
      if (locked && ars.current) ars.select(null, true);
      if (inp.tapped('0') && ars.target) ars.select(null);
      if (inp.tapped('r')) ars.reload();
    } else if (ars.current) ars.select(null, true);
    // K: set off the sticky bombs (on foot or from a vehicle)
    if (inp.tapped('k') && this.downT < 0 && ars.detonate()) this.toast('Boom');
    if (!onFoot && inp.touchMode) inp.aimHeld = false;   // the phone AIM toggle drops when you get in a vehicle
    const armed = onFoot && !!ars.current;
    if (this.fireBlock && !inp.fireHeld) this.fireBlock = false;   // the click that picked from the wheel does not fire
    const fireTap = inp.tapped('mouse0') && !this.fireBlock, fireHeld = inp.fireHeld && !this.fireBlock;
    if ((fireTap || inp.aimHeld) && !this.paused) this.lockMouse();
    // aim ray through the crosshair
    this.camera.updateMatrixWorld();
    this.camRay.origin.copy(this.camera.position);
    this.camera.getWorldDirection(this.camRay.direction);
    this.camRay.origin.addScaledVector(this.camRay.direction, 2.2);   // start in front of the player
    // Lowered while moving about, up when aiming (right mouse) or just after firing. Light guns come up fast,
    // heavy ones slowly (HANDLING); nothing comes up until it is out of the holster; reloading while aiming keeps
    // it half up.
    const h = HANDLING[CAT[ars.current ?? 'pistol']];
    if (armed && fireTap && ars.ready) this.lastShotT = this.t;
    this.aiming = armed && ars.ready && (inp.aimHeld || this.t - this.lastShotT < 1.2 || (fireHeld && !!ars.def?.auto));
    const aimT = this.aiming ? (ars.reloading ? 0.55 : 1) : 0;
    this.aimK += (aimT - this.aimK) * Math.min(1, dt * (aimT > this.aimK ? h.aimIn : h.aimOut));
    this.holdK += ((armed ? 1 : 0) - this.holdK) * Math.min(1, dt * 10);
    this.gunSprint += ((armed && !this.aiming && pl.speed > 5 ? 1 : 0) - this.gunSprint) * Math.min(1, dt * 6);
    const d = ars.def;
    if (this.arms) resetRig(this.arms);
    if (d && armed) {
      pl.human.group.updateMatrixWorld(true);
      const cat = CAT[ars.current!];
      const WUP = new THREE.Vector3(0, 1, 0);
      const fwd = new THREE.Vector3(Math.cos(pl.h), 0, Math.sin(pl.h)), rightB = new THREE.Vector3(-Math.sin(pl.h), 0, Math.cos(pl.h));
      // aimed: the barrel points at whatever is under the crosshair (it converges on it), not just parallel
      // to the view, so the gun visibly lines up with the target at any range
      if (this.t - this.aimTraceT > 0.1) {
        this.aimTraceT = this.t;
        this.aimDistT = clamp(ars.trace(this.camRay.origin, this.camRay.direction, 300, true).dist + 2.2, 4, 300);
      }
      this.aimDist = 1 / (1 / this.aimDist + (1 / this.aimDistT - 1 / this.aimDist) * Math.min(1, dt * 8));
      const chestP = new THREE.Vector3(pl.x, pl.y + 1.42, pl.z).addScaledVector(rightB, 0.16);
      const aimDir = this.camera.position.clone().addScaledVector(this.camRay.direction, this.aimDist).sub(chestP).normalize();
      // lowered, per weapon type: handguns down by the leg, long guns at low ready (muzzle down, a little across
      // the body), minigun at the hip, RPG resting on the shoulder. Sprinting: long guns across the chest.
      const lowDir = fwd.clone().multiplyScalar(Math.cos(h.lower)).addScaledVector(WUP, -Math.sin(h.lower));
      const long = cat === 'rifle' || cat === 'shotgun' || cat === 'sniper';
      if (long) lowDir.addScaledVector(rightB, -0.22); else if (cat === 'pistol' || cat === 'smg') lowDir.addScaledVector(rightB, 0.08);
      lowDir.normalize();
      if (long && this.gunSprint > 0.01) lowDir.lerp(fwd.clone().multiplyScalar(0.45).addScaledVector(WUP, 0.55).addScaledVector(rightB, -0.7).normalize(), this.gunSprint).normalize();
      // reloading: brought up in front of the chest, turned in across the body (handguns muzzle up a little)
      if (ars.reloadCarry > 0.01) {
        const rd = cat === 'pistol' || cat === 'smg' ? fwd.clone().multiplyScalar(0.85).addScaledVector(WUP, 0.4).addScaledVector(rightB, -0.3)
          : fwd.clone().multiplyScalar(0.92).addScaledVector(WUP, -0.12).addScaledVector(rightB, -0.38);
        lowDir.lerp(rd.normalize(), ars.reloadCarry).normalize();
      }
      const dir = lowDir.lerp(aimDir, this.aimK).normalize();
      // weight: the gun swings with the steps and lags behind a fast turn (much less when aimed, so it never
      // leaves the target), plus a slow breathing drift when held up
      this.gunPhase += pl.speed * dt * 4.2;
      const mv = clamp(pl.speed / 5, 0, 1) * h.sway * (1 - 0.8 * this.aimK);
      const ay = Math.atan2(aimDir.z, aimDir.x);
      const yr = angleDiff(this.prevAimYaw, ay) / Math.max(dt, 1e-3); this.prevAimYaw = ay;
      this.gunLag += (clamp(yr * 0.03 * h.lag, -0.22, 0.22) - this.gunLag) * Math.min(1, dt * 9);
      const swayY = Math.sin(this.gunPhase) * 0.05 * mv + this.gunLag * (1 - 0.75 * this.aimK) + Math.sin(this.t * 1.1) * 0.004 * h.sway * this.aimK;
      const swayP = Math.sin(this.gunPhase * 2) * 0.035 * mv + Math.sin(this.t * 0.8 + 1) * 0.004 * h.sway * this.aimK;
      if (Math.abs(swayY) + Math.abs(swayP) > 1e-5) {
        const rr = new THREE.Vector3(-dir.z, 0, dir.x).normalize();
        dir.applyAxisAngle(WUP, swayY).applyAxisAngle(rr, swayP).normalize();
      }
      const yaw = Math.atan2(dir.z, dir.x);
      const right = new THREE.Vector3(-Math.sin(yaw), 0, Math.cos(yaw));
      if (this.arms) {
        // chest + head follow the aim (twisting back from the bladed rifle stance); the upper body rocks back
        // with each shot (more for the shotgun / RPG, hardly at all for the minigun)
        const twist = angleDiff(pl.h, ay);
        const aimPitch = -Math.asin(clamp(aimDir.y, -1, 1));
        aimTorso(this.arms, rightB, aimPitch * 0.8 - ars.rc.up * h.torso * 1.4, -twist * 0.75, this.aimK);
      }
      const W = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3());
      const shR = this.arms ? W(this.arms.ua) : new THREE.Vector3(pl.x, pl.y + 1.45, pl.z).addScaledVector(right, 0.2);
      const shL = this.arms?.lua ? W(this.arms.lua) : shR.clone().addScaledVector(right, -0.36);
      // arm lengths (once per character): the pose keeps both hands within reach
      if (this.arms && this.reachFor !== this.arms) {
        const A = this.arms, len = (a: THREE.Object3D, b: THREE.Object3D, c: THREE.Object3D) => W(a).distanceTo(W(b)) + W(b).distanceTo(W(c));
        const r = len(A.ua, A.fa, A.hand);
        this.reach = { r, l: A.lua && A.lfa && A.lhand ? len(A.lua, A.lfa, A.lhand) : r }; this.reachFor = this.arms;
      }
      const pose = ars.holdPose(shR, shL, dir, right, this.aimK, fwd, this.gunSprint, this.arms ? this.reach : undefined);
      if (this.arms) {
        const A = this.arms, down = new THREE.Vector3(0, -1, 0), k = this.holdK, kl = k * pose.lw;
        armIK(A.ua, A.fa, A.hand, pose.rh, down.clone().addScaledVector(right, 0.9), k);
        orientHand(A.fa, A.hand, A.fingers.r, pose.rPalm, pose.rDir, k, -1);
        // any shortfall of the right hand moves the gun (and so the left hand's grip) to where the hand really is
        const shift = W(A.hand).sub(pose.rh).multiplyScalar(k);
        pose.lh.add(shift);
        if (A.lua && A.lfa && A.lhand && kl > 0.01) {
          armIK(A.lua, A.lfa, A.lhand, pose.lh, down.clone().addScaledVector(right, -0.5), kl);
          orientHand(A.lfa, A.lhand, A.fingers.l, pose.lPalm, pose.lDir, kl, 1);
        }
        pose.center.add(shift);
        curlFingers(A.hand, A.fingers.r, pose.rh.clone().addScaledVector(pose.rPalm, 0.05).addScaledVector(pose.rDir, 0.06), k);
        if (A.lhand && kl > 0.01) curlFingers(A.lhand, A.fingers.l, pose.lh.clone().addScaledVector(pose.lPalm, 0.05).addScaledVector(pose.lDir, 0.06), kl);
      }
      this.dbgPose = { rh: pose.rh, lh: pose.lh, lw: pose.lw * this.holdK };
      ars.place(pose.center, pose.gd, pose.roll);
    } else { ars.place(new THREE.Vector3()); this.dbgPose = null; }
    const before = ars.shots;
    // hip fire still goes where the crosshair is, but wider; aimed fire is tight
    const trig = armed && !this.wheelOn;
    ars.update(dt, trig && fireHeld && this.aimK > 0.6, trig && (fireTap || (this.aimK > 0.6 && fireTap)), inp.aimHeld, this.camRay);
    if (ars.shots > before && ars.current) {
      // recoil in the view: each gun its own kick (up, a pull to one side for some), most of it comes back by
      // itself; heavy guns also roll the view a little and shake it
      const id = ars.current, aimed = inp.aimHeld ? 0.7 : 1;
      const K = ({ pistol: [0.03, 0.25, 0, 0.07], uzi: [0.012, 0.9, 0, 0.05], shotgun: [0.07, 0.3, 0.012, 0.3], ak: [0.016, 0.55, 0.004, 0.09],
        m416: [0.011, 0.3, 0.002, 0.07], sniper: [0.04, 0.15, 0.01, 0.18], minigun: [0.0055, 0.8, 0.002, 0.12], rpg: [0.07, 0.2, 0.014, 0.45],
        grenade: [0, 0, 0, 0], sticky: [0, 0, 0, 0] } as Record<WeaponId, number[]>)[id];
      const k = K[0] * aimed;
      // the sniper's kick comes back almost at once, so the next shot is ready straight away
      this.camPitch -= k; this.kickAcc += k * (id === 'sniper' ? 0.95 : 0.75);
      // side pull: the AK walks right, SMGs / minigun wander both ways
      this.camYaw += (id === 'ak' ? 0.35 + Math.random() * 0.5 : (Math.random() - 0.5) * 2) * k * K[1];
      this.fireRoll += (Math.random() < 0.5 ? -1 : 1) * K[2] * aimed;
      this.effects.shake = Math.max(this.effects.shake, K[3] * (id === 'minigun' ? 1 : aimed));
      this.ui.xhair.classList.add('fire'); this.xhairT = 0.12;
    }
    if (this.kickAcc > 0) { const r = this.kickAcc * Math.min(1, dt * (ars.current === 'sniper' ? 14 : 7)); this.camPitch += r; this.kickAcc -= r; }
    // aimed: the view drifts a hair with breathing (more through a scope, more on the move); applied as a change
    // each frame so it never builds up or fights the mouse
    const scopedNow = armed && ars.current === 'sniper' && inp.aimHeld;
    const amp = scopedNow ? 0.0022 * (1 + clamp(pl.speed / 2, 0, 1) * 2) : armed && this.aiming ? 0.0005 : 0;
    this.swayAmp += (amp - this.swayAmp) * Math.min(1, dt * 3);
    const swy = Math.sin(this.t * 0.9) * this.swayAmp, swp = Math.sin(this.t * 1.33 + 1.2) * this.swayAmp * 0.7;
    this.camYaw += swy - this.swayY0; this.camPitch += swp - this.swayP0; this.swayY0 = swy; this.swayP0 = swp;
    this.xhairT -= dt; if (this.xhairT <= 0) this.ui.xhair.classList.remove('fire');
    ars.updateVehicles(dt);
    if (this.downT < 0 && this.t - this.lastHurtT > 5 && this.playerHp < 100) this.playerHp = Math.min(100, this.playerHp + dt * 6);
    // the player's own vehicle blew up
    if (pl.vehicle?.wrecked) { const v = pl.vehicle; v.setDriver(null); pl.vehicle = null; pl.x = v.x + 3; pl.z = v.z + 3; }
    this.effects.setViewport(this.renderer.domElement.height, this.camera.fov);
    // smoke is pushed aside by you and by the vehicle you drive through it
    const mv = pl.vehicle;
    this.effects.setMovers(mv ? [{ x: mv.x, y: mv.y, z: mv.z, vx: mv.vx, vz: mv.vz, r: mv.halfL + 1 }] : [{ x: pl.x, y: pl.y, z: pl.z, vx: Math.cos(pl.h) * pl.speed, vz: Math.sin(pl.h) * pl.speed, r: 0.8 }]);
    this.effects.update(dt);
    // indoors (under a roof): gunfire echoes like a room, not a street
    if ((this.envT -= dt) <= 0) { this.envT = 0.4; this.sound.indoor = this.world.ceilingAt(pl.x, pl.z) < Infinity; }
    dentWork(2);
    this.skids?.update(dt);
    // HUD
    const scoped = armed && ars.current === 'sniper' && inp.aimHeld && this.camera.fov < ars.scopeFov + 9;
    pl.human.group.visible = !pl.vehicle && !scoped && !this.cabHide;
    ars.gun.visible = armed && !scoped && !this.cabHide;
    this.ui.xhair.classList.toggle('show', armed && this.aiming && !scoped);
    this.ui.xhair.classList.toggle('enemy', armed && this.aimK > 0.5 && this.targetUnderCrosshair());
    this.ui.scope.classList.toggle('show', scoped);
    this.updateHud();
    this.updateDmgArcs();
  }

  /** A person or vehicle right under the crosshair (turns it red). */
  private targetUnderCrosshair() {
    const o = this.camRay.origin, dv = this.camRay.direction;
    for (const p of this.peds) {
      if (p.down > 0) continue;
      const tx = p.x - o.x, tz = p.z - o.z, t = tx * dv.x + tz * dv.z;
      if (t < 0 || t > 160) continue;
      const cx = o.x + dv.x * t - p.x, cz = o.z + dv.z * t - p.z, cy = o.y + dv.y * t - p.y;
      if (cx * cx + cz * cz < 0.16 && cy > 0 && cy < 1.85) return true;
    }
    for (const v of this.traffic.vehicles) {
      if (v.dead || v.wrecked || v === this.player.vehicle) continue;
      const tx = v.x - o.x, tz = v.z - o.z, t = tx * dv.x + tz * dv.z;
      if (t < 0 || t > 160) continue;
      const cy = o.y + dv.y * t - v.y;
      for (const c of v.circles()) { const ex = o.x + dv.x * t - c.x, ez = o.z + dv.z * t - c.z; if (ex * ex + ez * ez < c.r * c.r && cy > 0 && cy < 2.2) return true; }
    }
    return false;
  }

  /** Gunfire at (x, z): everyone within earshot reacts in their own time and way (see Ped.hearShot).
      Returns how many could tell where it came from. */
  private alarm(x: number, z: number) {
    let witnesses = 0;
    for (const p of this.peds) {
      if (p.cop || p.down > 0) continue;
      const d = Math.hypot(p.x - x, p.z - z);
      if (d > 70) continue;
      const seen = d < 18 || this.sightClear(p.x, p.z, x, z);
      if (!seen && d > 45) continue;   // muffled behind buildings: too far to place it
      p.hearShot(x, z, d, seen);
      if (d < 55) witnesses++;
    }
    return witnesses;
  }

  /** game time the player last fired */
  private lastFireT = -99;
  /** Do the police treat you as a danger (allowed to shoot)? A gun in your hand, shooting a moment ago, three or
      more stars, or running from them in a vehicle. Otherwise they come to arrest you, guns drawn but held low. */
  copThreat() {
    return !!this.arsenal?.current || this.t - this.lastFireT < 12 || this.police.stars >= 3 || (!!this.player.vehicle && this.police.stars >= 2);
  }

  private onShot(x: number, z: number) {
    this.lastFireT = this.t;
    const witnesses = this.alarm(x, z);
    // drivers nearby: most floor it, some jump out and run
    for (const v of this.traffic.vehicles) {
      if (v.driver !== 'ai' || !v.ai || v.panicT > 0 || Math.hypot(v.x - x, v.z - z) > 45) continue;
      if (Math.random() < 0.7 || Math.abs(v.speed) > 9) v.panicT = 6 + Math.random() * 4;
      else { v.ai = null; v.speed = 0; v.vx *= 0.3; v.vz *= 0.3; v.setDriver(null); this.ejectDriver(v, false); }
    }
    if (witnesses || this.police.nearestCop(x, z) < 80) this.crime(1, 'Shots fired');
  }

  /** A bullet (or blast) got the person driving: wounded ones floor it or bail out, a dead one slumps on the wheel. */
  private hitOccupant(v: Vehicle, dmg: number, head: boolean, x: number, y: number, z: number, dx: number, dz: number) {
    if (v.occDead || v.wrecked || v.driver === 'player') return;
    const cop = v.type === 'police' || v.driver === 'police';
    this.effects.blood(x, y, z, dx, dz, head ? 1.4 : 0.9);
    v.bloodSplat(new THREE.Vector3(x, y, z), new THREE.Vector3(dx, -0.12, dz).normalize());
    v.occHp -= head ? dmg * 5 : dmg;   // a head shot is the end
    if (v.occHp > 0) {
      if (v.driver === 'ai' && v.ai && Math.random() < 0.55) v.panicT = 12;
      else if (v.driver === 'ai') {   // stops and stumbles out, bleeding
        v.ai = null; v.vx *= 0.4; v.vz *= 0.4; v.setDriver(null);
        const p = this.ejectDriver(v, false);
        if (p) p.hp = Math.min(p.hp, Math.max(15, v.occHp * 0.6));
        v.occHp = 100;
      }
      return;
    }
    v.occDead = true;
    v.deadSteer = (Math.random() - 0.5) * 0.4;
    v.ai = null; v.rageT = 0; v.panicT = 0;
    if (cop) this.police.chasers = this.police.chasers.filter((c) => c !== v);
    v.setDriver(null);
    this.onKill(cop ? 'cop' : 'ped', v.x, v.z);
  }

  private onKill(kind: 'ped' | 'cop' | 'vehicle', x: number, z: number) {
    stat(`kill_${kind}`);
    for (const p of this.peds) if (Math.hypot(p.x - x, p.z - z) < 70) p.panic(x, z);
    this.police.chasers = this.police.chasers.filter((c) => !c.wrecked);
    if (kind === 'ped') this.crime(2, 'Murder', true);
    else if (kind === 'cop') this.crime(3, 'Killed a police officer', true);
    else this.crime(2, 'Vehicle destroyed');
  }

  /* ---- incoming fire: which way is it coming from ---- */
  private dmgArcs: { el: HTMLElement; x: number; y: number; z: number; t0: number; dur: number; hit: boolean }[] = [];
  /** Angle of a world point relative to where the camera looks (+ = to the right), and its elevation. */
  private relDir(x: number, y: number, z: number) {
    const pl = this.player, o = pl.vehicle ?? pl;
    const a = angleDiff(this.camYaw, Math.atan2(z - o.z, x - o.x));
    const el = Math.atan2(y - ((o.y ?? 0) + 1.3), Math.hypot(x - o.x, z - o.z));
    return { a, el };
  }
  /** Show where a shot came from: a red arc for a hit, a faint white one for a near miss. Kept pointing at the shooter. */
  incoming(x: number, y: number, z: number, hit: boolean) {
    // reuse the arc already pointing that way, else the oldest
    let slot = this.dmgArcs.find((s) => this.t - s.t0 < s.dur && Math.hypot(s.x - x, s.z - z) < 4);
    if (!slot) slot = this.dmgArcs.reduce((a, b) => (a.t0 < b.t0 ? a : b), this.dmgArcs[0]);
    if (!slot) return;
    if (slot.hit && this.t - slot.t0 < slot.dur && !hit) return;   // don't downgrade a fresh hit to a miss
    Object.assign(slot, { x, y, z, t0: this.t, dur: hit ? 2.2 : 1.3, hit });
    slot.el.className = hit ? 'hit' : 'miss';
  }
  private updateDmgArcs() {
    for (const s of this.dmgArcs) {
      const age = this.t - s.t0;
      if (age > s.dur) { if (s.el.style.opacity !== '0') s.el.style.opacity = '0'; continue; }
      const { a, el } = this.relDir(s.x, s.y, s.z);
      const k = age < 0.08 ? age / 0.08 : 1 - Math.pow((age - 0.08) / (s.dur - 0.08), 1.6);
      s.el.style.opacity = (Math.max(0, k) * (s.hit ? 1 : 0.8)).toFixed(3);
      s.el.style.transform = `rotate(${a.toFixed(3)}rad)`;
      const cls = (s.hit ? 'hit' : 'miss') + (el > 0.3 ? ' up' : el < -0.3 ? ' down' : '');
      if (s.el.className !== cls) s.el.className = cls;
    }
  }

  private hurtPlayer(dmg: number, fromX: number, fromZ: number, fromY?: number) {
    if (this.downT >= 0) return;
    const ry = fromY ?? (this.player.y ?? 0) + 1.3;
    if (Math.hypot(fromX - this.player.x, fromZ - this.player.z) > 1.5) {
      this.incoming(fromX, ry, fromZ, true);
      // the red edge glow comes from the shooter's side of the screen
      const { a } = this.relDir(fromX, ry, fromZ);
      const hx = 50 + Math.sin(a) * 62, hy = 50 - Math.cos(a) * 62;
      if (this.ui.hurt) this.ui.hurt.style.background = `radial-gradient(circle at ${hx.toFixed(0)}% ${hy.toFixed(0)}%, rgba(190,0,0,.55) 0%, rgba(150,0,0,.18) 38%, transparent 62%)`;
      // camera jolt away from the shooter's side (behind: straight tip, no roll)
      const s = Math.sin(a);
      this.hitSide = Math.abs(Math.cos(a)) > 0.92 && Math.cos(a) < 0 ? 0 : -Math.sign(s) || 0;
      this.hitJolt = Math.min(1, this.hitJolt + 0.35 + dmg * 0.03);
    }
    // on foot a solid hit breaks your stride for a moment (a stumble, not a stop)
    // (fromY is only given for gunshots: being run over keeps its own knock-back velocity)
    if (!this.player.vehicle && fromY !== undefined && dmg >= 6) { this.pvx *= 0.6; this.pvz *= 0.6; }
    this.playerHp -= dmg * (this.player.vehicle ? 0.35 : 0.5);   // tough hero: takes a lot before going down
    this.lastHurtT = this.t;
    const pl = this.player;
    this.ui.hurt?.classList.remove('flash'); void this.ui.hurt?.offsetWidth; this.ui.hurt?.classList.add('flash');
    this.effects.blood(pl.x, pl.y + 1.2, pl.z, pl.x - fromX, pl.z - fromZ, 0.6);
    if (this.playerHp <= 0) {
      if (pl.vehicle) { pl.vehicle.setDriver(null); pl.vehicle = null; }
      this.arsenal.select(null, true);
      this.downT = 0;
      stat('death');
      this.banner('YOU ARE DOWN', 3.4);
    }
  }

  /** A crime sets the wanted level to at least `min` stars. Only killing raises it further, one step per crime
   *  (at most one step every 6 s), so a long burst of shooting stays at 1 star instead of racing to 5. */
  private escalateT = 0;
  crime(min: number, why: string, escalate = false) {
    const before = this.police.stars;
    let want = Math.max(before, min);
    if (escalate && before >= min && this.t > this.escalateT) want = before + 1;
    if (want <= before) return;
    if (escalate) this.escalateT = this.t + 6;
    this.police.addStar(Math.min(5, want) - before);
    if (this.police.stars > before) { stat('crime', why); this.banner(why.toUpperCase(), 1.4, true); this.sound.beep(660, 0.2); }
  }

  private vehicleCollisions(dt = 1 / 60) {
    const pl = this.player;
    const vs = this.traffic.vehicles.filter((v) => !v.dead && Math.abs(v.x - pl.x) < 200 && Math.abs(v.z - pl.z) < 200);
    const kin = (v: Vehicle) => !!v.ai && v.driver === 'ai' && v.kinematic;   // far-off traffic on its lane; near cars are real bodies
    for (let i = 0; i < vs.length; i++) for (let j = i + 1; j < vs.length; j++) {
      const a = vs[i], b = vs[j];
      if (Math.abs(a.x - b.x) > 14 || Math.abs(a.z - b.z) > 14 || Math.abs(a.y - b.y) > 2.5) continue;
      {
        // solid boxes, real size of each model: they touch body to body, corners included
        let ct = boxVsBox(a, b);
        if (!ct) continue;
        // continuous collision: fast cars can be deep inside each other by the time the step checks, and the
        // shortest way out may then be sideways (they'd slip through each other). Step both back along this step's
        // motion to the moment they first touched and take the hit there.
        if (ct.pen > 0.12 && !(kin(a) && kin(b))) {
          const ax = a.x, az = a.z, bx = b.x, bz = b.z;
          const at = (m: number) => { a.x = ax - a.vx * dt * m; a.z = az - a.vz * dt * m; b.x = bx - b.vx * dt * m; b.z = bz - b.vz * dt * m; };
          at(1);
          if (!boxVsBox(a, b)) {   // apart at the start of the step: find when they met
            let lo = 0, hi = 1;
            for (let it = 0; it < 10; it++) { const m = (lo + hi) / 2; at(m); if (boxVsBox(a, b)) lo = m; else hi = m; }
            at(lo);
            ct = boxVsBox(a, b) ?? ct;
          } else { a.x = ax; a.z = az; b.x = bx; b.z = bz; }
        }
        const { nx, nz, pen, px, pz } = ct;                          // normal points from a to b
        const rax = px - a.x, raz = pz - a.z, rbx = px - b.x, rbz = pz - b.z;
        const vax = a.vx - a.w * raz, vaz = a.vz + a.w * rax, vbx = b.vx - b.w * rbz, vbz = b.vz + b.w * rbx;
        const vn = (vbx - vax) * nx + (vbz - vaz) * nz;            // < 0: closing
        if (kin(a) && kin(b)) {          // two AI cars nudging: soft push, no physics
          a.ai!.pushX -= nx * pen * 0.5; a.ai!.pushZ -= nz * pen * 0.5; b.ai!.pushX += nx * pen * 0.5; b.ai!.pushZ += nz * pen * 0.5;
          a.speed *= 0.6; b.speed *= 0.6;
          continue;
        }
        // a hard hit knocks an AI car out of traffic: it becomes a free rigid body
        for (const v of [a, b]) if (kin(v) && -vn > 3.5) this.driverReacts(v, (v === a ? b : a).driver === 'player');
        const ia = kin(a) ? 0 : 1 / a.mass, ib = kin(b) ? 0 : 1 / b.mass;
        if (ia + ib === 0) continue;
        a.x -= nx * pen * ia / (ia + ib); a.z -= nz * pen * ia / (ia + ib);
        b.x += nx * pen * ib / (ia + ib); b.z += nz * pen * ib / (ia + ib);
        if (vn >= 0) continue;
        const e = -vn > 10 ? 0.12 : 0.28;
        const J = -(1 + e) * vn / (ia + ib);
        const jx = nx * J, jz = nz * J;
        a.vx -= jx * ia; a.vz -= jz * ia; b.vx += jx * ib; b.vz += jz * ib;
        a.w -= (rax * jz - raz * jx) * ia / a.inertia * 0.6;
        b.w += (rbx * jz - rbz * jx) * ib / b.inertia * 0.6;
        a.limitSpin(); b.limitSpin();
        for (const v of [a, b]) { v.speed = v.vx * v.dirX + v.vz * v.dirZ; if (-vn > 4) v.assistOff = Math.max(v.assistOff, Math.min(0.8, -vn * 0.05)); }
        // only a really violent hit (over ~75 km/h closing) lifts the lighter car off its wheels; ordinary crashes
        // crumple and shove, they don't throw cars into the air or roll them
        if (-vn > 21) { const lt = ia >= ib ? a : b; if (!kin(lt)) lt.launch(0, Math.min(3, 0.6 + (-vn - 21) * 0.1), 0, Math.min(2.6, (-vn - 21) * 0.09)); }
        const mine = a.driver === 'player' ? a : b.driver === 'player' ? b : null;
        if (-vn > 2.5) {
          this.crashFx(mine ?? a, -vn, px, pz);
          const other = mine === a ? b : a;
          if (mine && other.type === 'police' && -vn > 5) this.crime(2, 'Rammed a police car');
          this.crashDamage(other, -vn);   // both cars count the hit
          if (-vn > 5) other.dent(px, other.y + 0.6, pz, (-vn - 5) * 0.012);
        }
      }
    }
  }

  get pedTarget() { return Math.round((this.mobile ? 26 : 45) * this.gfx.npcDensity); }

  private updatePeds(dt: number) {
    const pl = this.player, v = pl.vehicle;
    Ped.parked = this.traffic.vehicles.filter((o) => !o.dead && o.type !== 'heli' && o.type !== 'bike' && Math.hypot(o.vx, o.vz) < 0.5).map((o) => ({ x: o.x, z: o.z, r: o.halfL * 0.8 }));
    const cam = this.camera.position;
    // who you are looking at (name, job, health over the crosshair)
    let look: Ped | null = null, lookD = this.aiming ? 45 : 9;
    const ro = this.camRay.origin, rd = this.camRay.direction;
    for (const p of this.peds) {
      if (p.down > 0 || !p.human.group.visible) continue;
      const t = (p.x - ro.x) * rd.x + (p.z - ro.z) * rd.z;
      if (t <= 0 || t > lookD) continue;
      if (Math.hypot(ro.x + rd.x * t - p.x, ro.z + rd.z * t - p.z) < 0.7) { look = p; lookD = t; }
    }
    const tag = this.ui.tag ?? (this.ui.tag = Object.assign(document.createElement('div'), { id: 'tag' }));
    if (!tag.parentElement) document.body.appendChild(tag);
    if (look && !v) {
      const k = clamp(look.hp / look.maxHp, 0, 1);
      const mood = look.angryT > 0 ? ' · <i>hostile</i>' : look.surrenderT > 0 ? ' · hands up' : look.fleeT > 0 || look.runT > 0 ? ' · scared' : look.hp < look.maxHp * 0.55 ? ' · wounded' : '';
      tag.innerHTML = `<b>${look.name}</b> · ${look.roleLabel}${mood}<span><em style="width:${Math.round(k * 100)}%"></em></span>`;
      tag.classList.add('show'); tag.classList.toggle('foe', look.angryT > 0);
    } else tag.classList.remove('show');
    for (const p of this.peds) {
      // far people are not drawn or animated (skinned meshes are the most expensive thing to draw)
      p.human.group.visible = Math.hypot(p.x - cam.x, p.z - cam.z) < this.pedDraw;
      // two people stopping close together chat: they stop together and face each other
      if (p.pauseT <= 0) p.chatWith = null;
      else if (!p.chatWith && p.fleeT <= 0 && p.runT <= 0 && p.down === 0) {
        for (const o of this.peds) {
          if (o === p || o.down !== 0 || o.fleeT > 0 || o.runT > 0 || o.angryT > 0 || Math.abs(o.x - p.x) > 2.4 || Math.abs(o.z - p.z) > 2.4) continue;
          p.chatWith = o; o.chatWith = p; o.pauseT = p.pauseT = Math.max(p.pauseT, 4 + Math.random() * 5);
          break;
        }
      }
      p.target = p.angryT > 0 && this.downT < 0 ? pl : null;
      // on a job (guard post, walking to a car, checking papers) unless something scarier is going on
      if (p.task && !this.duties.free(p)) p.task = null;
      if (p.task) this.duties.step(p, dt);
      else if (!(p.cop && p.copState && p.down === 0)) p.update(dt, this.world);   // officers on a job: moved by updateCops
      const d = Math.hypot(p.x - pl.x, p.z - pl.z);
      if (p.down === 0) {
        // gun pointed at them
        const ars = this.arsenal;
        if (this.aiming && ars?.current && ars.current !== 'grenade' && ars.current !== 'sticky' && d < 35 && p.reactCool <= 0) {
          const o = this.camRay.origin, dv = this.camRay.direction;
          const t = (p.x - o.x) * dv.x + (p.z - o.z) * dv.z;
          if (t > 0 && Math.hypot(o.x + dv.x * t - p.x, o.z + dv.z * t - p.z) < 0.9) p.aimedAt(pl.x, pl.z);
        }
        // fists: an angry one hits you when close (gives up if you drive off)
        p.hitCool -= dt;
        if (p.angryT > 0) {
          if (v && Math.abs(v.speed) > 6) p.angryT = Math.min(p.angryT, 2);
          else if (!v && d < 1.35 && p.hitCool <= 0 && this.downT < 0) {
            p.hitCool = 1.05;
            this.hurtPlayer(7, p.x, p.z);
            this.sound.crash(2);
            if (this.effects) this.effects.shake = Math.max(this.effects.shake, 0.3);
          }
        }
        // local goons don't like a gun being waved around near them
        if (p.role === 'goon' && p.angryT <= 0 && !v && this.arsenal?.current && d < 9 && p.reactCool <= 0) { p.angryT = 16; p.reactCool = 8; }
        // wounded: leaves a blood trail
        if (p.hp < p.maxHp * 0.55 && Math.random() < dt * 2.5) this.effects?.blood(p.x, p.y + 0.85, p.z, 0, 0, 0.15);
        // the horn clears the way
        if (v && this.input.horn && d < 18) {
          const ahead = (p.x - v.x) * v.dirX + (p.z - v.z) * v.dirZ, side = Math.abs((p.x - v.x) * -v.dirZ + (p.z - v.z) * v.dirX);
          const vs = Math.max(2, Math.abs(v.speed));
          if (ahead > 0 && side < 3.5) p.seeCar(v.x, v.z, v.vx / vs, v.vz / vs, ahead / vs, true);
        }
        if (p.human.group.visible) this.posePed(p);
      }
      if (p.armed) this.updateShooter(p, dt, d);
      // far off and out of sight: gone (never in front of you); officers on a job stay until it is done
      if (d > 260 && (d > 340 || this.hiddenAt(p.x, p.z)) && (!p.copState || d > 420)) p.dead = true;
      if (p.down === 0) for (const o of this.traffic.vehicles) {   // runaway / crashed cars hit people too
        // a police car on a chase or a runaway car coming at them: noticed (or not) like any other car
        if (o !== v && !o.dead && o.driver !== 'ai' && Math.abs(o.x - p.x) < 24 && Math.abs(o.z - p.z) < 24) {
          const os = Math.hypot(o.vx, o.vz);
          if (os > 5) {
            const ux = o.vx / os, uz = o.vz / os, ah = (p.x - o.x) * ux + (p.z - o.z) * uz;
            if (ah > 0 && Math.abs((p.x - o.x) * -uz + (p.z - o.z) * ux) < 2.6 && ah / os < 2.4) p.seeCar(o.x, o.z, ux, uz, ah / os);
          }
        }
        // traffic brakes for people (see Traffic.update); one that still can't stop in time (someone stepped out
        // right in front) knocks them over instead of shoving them along the road. Scripted cars (convoy, a parked
        // police car) never run people down.
        const aiFast = o.driver === 'ai' && !!o.ai && !o.keep && Math.hypot(o.vx, o.vz) > 4;
        if (o === v || o.dead || (o.driver === 'ai' && !aiFast) || Math.hypot(o.vx, o.vz) < (aiFast ? 4 : 5) || o.y > p.y + 1.4) continue;
        if (Math.abs(o.x - p.x) > 6 || Math.abs(o.z - p.z) > 6) continue;
        for (const c of o.circles()) if (Math.hypot(p.x - c.x, p.z - c.z) < c.r + 0.35) {
          if (p.hit(o.vx, o.vz)) { this.effects?.blood(p.x, p.y + 1, p.z, o.vx / 10, o.vz / 10, 0.8); if (p.killed) this.effects?.pool(p.x, p.z, p.y); }
          break;
        }
      }
      if ((p.down > 0 && (p.down < 3 || p.rag)) || (p.down === 0 && !p.task)) this.keepOutOfCars(p);   // nobody walks through a car
      if (!v || p.down > 0 || v.y > p.y + 1.4) continue;
      // player's vehicle vs pedestrian
      const sp = Math.abs(v.speed);
      for (const c of v.circles()) {
        const dd = Math.hypot(p.x - c.x, p.z - c.z);
        if (dd < c.r + 0.35) {
          if (sp > 3 && p.hit(v.vx, v.vz)) {
            this.sound.crash(4);
            this.effects?.blood(p.x, p.y + 1, p.z, v.vx / 10, v.vz / 10, sp > 9 ? 1.2 : 0.5);
            if (p.killed) { this.effects?.pool(p.x, p.z, p.y); this.onKill('ped', p.x, p.z); }
            this.crime(1, 'Hit a pedestrian');
          } else if (sp <= 3) {
            const k = (c.r + 0.35 - dd) / (dd || 1);
            p.x += (p.x - c.x) * k; p.z += (p.z - c.z) * k;
          }
        }
      }
      // a vehicle coming at them: some see it early and step aside, some only at the last moment, some freeze or
      // step the wrong way, some never see it at all (nobody dodges every car perfectly)
      const vsp = Math.hypot(v.vx, v.vz);
      if (vsp > 4 && d < 30) {
        const ux = v.vx / vsp, uz = v.vz / vsp, ahead = (p.x - v.x) * ux + (p.z - v.z) * uz;
        const side = Math.abs((p.x - v.x) * -uz + (p.z - v.z) * ux);
        if (ahead > 0 && side < 2.6 && ahead / vsp < 2.4) p.seeCar(v.x, v.z, ux, uz, ahead / vsp, this.input.horn);
      }
    }
    // people keep a little personal space (and don't walk through you)
    const ps = this.peds;
    for (let i = 0; i < ps.length; i++) {
      const a = ps[i];
      if (a.down > 0) continue;
      for (let j = i + 1; j < ps.length; j++) {
        const b = ps[j];
        if (b.down > 0) continue;
        const dx = b.x - a.x, dz = b.z - a.z;
        if (Math.abs(dx) > 1.9 || Math.abs(dz) > 1.9) continue;
        const d = Math.hypot(dx, dz);
        // about to walk into each other: each steps a little to their own left (as people do here) to pass
        if (d >= 0.62 && d < 1.9) {
          for (const [m, o, sx, sz] of [[a, b, dx, dz], [b, a, -dx, -dz]] as const) {
            if (m.curSpd < 0.5 || m.fleeT > 0 || m.task || m.copState) continue;
            const fx = Math.cos(m.h), fz = Math.sin(m.h);
            if ((fx * sx + fz * sz) / d < 0.75) continue;   // not heading at them
            const lx = fz, lz = -fx;   // the walker's left
            m.nudgeX += (lx * 0.7 - m.nudgeX) * 0.2; m.nudgeZ += (lz * 0.7 - m.nudgeZ) * 0.2;
            void o;
          }
          continue;
        }
        if (d < 0.62 && d > 1e-4) { const k = (0.62 - d) * 0.5 / d; a.x -= dx * k; a.z -= dz * k; b.x += dx * k; b.z += dz * k; }
      }
      if (!v && this.downT < 0) {
        const dx = a.x - pl.x, dz = a.z - pl.z, d = Math.hypot(dx, dz);
        if (d < 0.7 && d > 1e-4) { const k = (0.7 - d) / d; a.x += dx * k; a.z += dz * k; }
      }
      // a body on the ground: passers-by see it and run
      if (a.fleeT <= 0 && a.runT <= 0 && a.angryT <= 0 && !a.cop && Math.random() < dt * 1.5) {
        for (const o of ps) if (o.killed && Math.abs(o.x - a.x) < 9 && Math.abs(o.z - a.z) < 9) { a.panic(o.x, o.z); break; }
      }
    }
    // people who got out of cars add up while you stay in one area (passers-by only went once 260 m off): beyond the
    // target, the farthest ordinary passer-by out of sight (over 70 m away) quietly goes, one a second. Never an
    // officer, a guard on duty, anyone armed, hurt, angry or on their way somewhere.
    if ((this.pedTrimT -= dt) <= 0) {
      this.pedTrimT = 1;
      // counted like the spawner's own target: ordinary passers-by only (guards and officers come on top)
      const civ = this.peds.reduce((n, p) => n + (!p.cop && !p.task && !p.dead ? 1 : 0), 0);
      if (civ > this.pedTarget + 8) {
        let far: Ped | null = null, fd = 70;
        for (const p of this.peds) {
          if (p.cop || p.task || p.armed || p.copState || p.down !== 0 || p.angryT > 0 || p.dead) continue;
          const d = Math.hypot(p.x - pl.x, p.z - pl.z);
          if (d > fd && this.hiddenAt(p.x, p.z)) { far = p; fd = d; }
        }
        if (far) far.dead = true;
      }
    }
    for (const p of this.peds) if (p.dead) { this.scene.remove(p.human.group); if (p.gun) this.scene.remove(p.gun); }
    this.peds = this.peds.filter((p) => !p.dead);
    const want = this.pedTarget;
    // newcomers walk in from round a corner or from behind you, never appear in plain view
    for (let i = 0; i < 2 && this.peds.length < want; i++) this.addPed(55, 200, true);
  }

  /** game time until which weapons can't be drawn (taken after dying or an arrest) */
  private weaponLockUntil = 0;
  private respawn(why: 'hospital' | 'busted') {
    const pl = this.player;
    // consequence: the wanted level is wiped, but you lose your weapons for two minutes
    this.weaponLockUntil = this.t + 120;
    this.arsenal.select(null, true);
    this.banner(why === 'hospital' ? 'DISCHARGED FROM HOSPITAL' : 'RELEASED FROM CUSTODY', 3.2, true, 'Weapons taken · back in 2 minutes');
    if (pl.vehicle) { pl.vehicle.setDriver(null); pl.vehicle = null; }
    this.police.clear();
    for (const v of [...this.traffic.vehicles]) if (v.type === 'police' && !v.ai) this.traffic.remove(v);
    this.traffic.vehicles = this.traffic.vehicles.filter((v) => !v.dead);
    pl.x = this.start0.x; pl.z = this.start0.z; pl.y = 0; pl.h = this.start0.h + Math.PI / 2; pl.speed = 0; this.pvx = this.pvz = 0;
    this.camYaw = pl.h;
    this.bustedT = -1;
  }

  /* ------------------------------------------------------------ camera, hud, audio */

  /* GTA-style third-person camera: a pivot that follows the player with springs, an orbit
     (yaw/pitch from the mouse) around it, a boom that shortens against walls, auto-follow behind
     the direction of travel when the player leaves the mouse alone, speed-based distance + FOV. */
  private camPivot = new THREE.Vector3();
  /** a knocked-down / thrown person is pushed out of any car body they end up inside, and carried along by it */
  private keepOutOfCars(p: Ped) {
    for (const o of this.traffic.vehicles) {
      if (o.dead || o.type === 'heli' || Math.abs(o.x - p.x) > 7 || Math.abs(o.z - p.z) > 7) continue;
      const top = o.y + ((o.group.children[0]?.userData.height as number | undefined) ?? 1.6);
      // a limp body: every joint is pushed out of the car's body (and carried along by it), none left inside
      if (p.rag) { p.pushedBy({ x: o.x, z: o.z, h: o.h, halfL: o.halfL, halfW: o.halfW, y: o.y, top, vx: o.vx, vz: o.vz }); continue; }
      if (p.y > top || p.y + 1.2 < o.y) continue;
      const c = Math.cos(o.h), s = Math.sin(o.h), dx = p.x - o.x, dz = p.z - o.z;
      const lx = dx * c + dz * s, lz = -dx * s + dz * c, ex = o.halfL + 0.3, ez = o.halfW + 0.3;
      if (Math.abs(lx) >= ex || Math.abs(lz) >= ez) continue;
      // out through the nearest face; the person's speed along that face's normal is at least the car's
      const px = ex - Math.abs(lx), pz = ez - Math.abs(lz);
      const nx = px < pz ? Math.sign(lx) || 1 : 0, nz = px < pz ? 0 : Math.sign(lz) || 1;
      const wx = nx * c - nz * s, wz = nx * s + nz * c;   // normal in world space
      if (px < pz) { p.x += wx * px; p.z += wz * px; } else { p.x += wx * pz; p.z += wz * pz; }
      const vn = p.vx * wx + p.vz * wz, cn = o.vx * wx + o.vz * wz;
      if (vn < cn + 0.5) { const add = cn + 0.5 - vn; p.vx += wx * add; p.vz += wz * add; }
    }
  }

  private aimCam = AIM_CAM.pistol;
  private camVehs: Vehicle[] = [];
  private camLift = 0; private hoodCam = false;
  private fallV = 0;
  private camDist = 4;
  introT = -1;
  private introFrom: THREE.Vector3 | null = null;
  private introLook: THREE.Vector3 | null = null;
  /* camera feel: blends between on-foot / sprint / aim framing, car accel lag, footstep bob */
  private aimBlend = 0; private runBlend = 0; private camAcc = 0; private bobPhase = 0; private bobAmp = 0;
  private revBlend = 0; private turnLead = 0;
  /** being hit: a short camera jolt away from the shooter (decays in ~0.3 s) */
  private hitJolt = 0; private hitSide = 0;
  /** camera roll from a heavy gun's kick (springs back) */
  private fireRoll = 0;
  private envT = 0;
  private updateCamera(dt: number) {
    const pl = this.player, v = pl.vehicle;
    const damp = (rate: number) => 1 - Math.exp(-rate * dt);
    const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
    const armed = !v && this.aiming && this.downT < 0;
    const zoom = armed && this.input.aimHeld;
    // C cycles 3 clearly different views: 0 normal chase, 1 far + high, 2 close (cockpit cam in a car)
    const far = this.camMode === 1, close = this.camMode === 2;
    const mult = far ? 1.6 : close ? 0.72 : 1;
    // over-the-shoulder aim eases in (~0.2 s) and out a bit slower, never snaps
    this.aimBlend += ((armed ? 1 : 0) - this.aimBlend) * damp(armed ? 11 : 6);
    const A = v ? 0 : this.aimBlend;
    // sprinting: the camera drops back and the view widens a little (sense of speed)
    const runT = !v && !armed && pl.speed > 5.0 ? clamp((pl.speed - 5.0) / 2.0, 0, 1) : 0;
    this.runBlend += (runT - this.runBlend) * damp(runT > this.runBlend ? 1.8 : 3);
    const R = this.runBlend;
    let dist: number, pivotH: number, shoulder = 0, restPitch: number;
    if (v) {
      const sp = Math.hypot(v.vx, v.vz);
      // the camera trails back under hard acceleration and closes in under braking (a spring on the boom)
      this.camAcc += (clamp(v.accLong, -14, 9) - this.camAcc) * damp(v.airborne ? 0.5 : 2.5);
      const fwd = v.vx * v.dirX + v.vz * v.dirZ;
      // reversing: after a moment of steady backing up the camera rises and pulls back so the road behind shows
      // (it stays behind the car, so W/S/A/D never flip; hold V to look straight back)
      const backing = fwd < -1.5 && !v.airborne;
      this.revBlend += ((backing ? 1 : 0) - this.revBlend) * damp(backing ? 1.6 : 2.6);
      const Rv = this.revBlend;
      dist = v.spec.camDist * 0.82 * mult * (1 + Math.min(0.3, sp * 0.009)) * (1 + clamp(this.camAcc * 0.011, -0.09, 0.08)) * (1 + 0.16 * Rv);
      pivotH = v.spec.camHeight * 0.52 * (1 + 0.12 * Rv) * (far ? 1.45 : 1);
      restPitch = 0.17 + 0.15 * Rv + (far ? 0.1 : 0);
      if (this.camIdle > 0.9) {
        // follow the direction the car is actually moving (shows the drift), or its nose when slow;
        // in a corner the view leads a little into the turn (where you are going, not where you were)
        const velYaw = Math.atan2(v.vz, v.vx);
        let want = v.h;
        if (sp > 4 && fwd > 0) want = v.h + angleDiff(v.h, velYaw) * 0.65 + this.turnLead;
        this.turnLead += ((fwd > 0 && !v.airborne ? v.steerVis * 0.42 * clamp((sp - 3) / 12, 0, 1) : 0) - this.turnLead) * damp(2.2);
        let rate = sp < 1 ? 1.2 : 3.2 + Math.min(4, sp * 0.15);
        if (v.airborne || v.flipped) rate *= 0.2;   // flying / tumbling: the view stays steady instead of spinning with it
        this.camYaw += angleDiff(this.camYaw, want) * damp(rate);
        this.camPitch += (restPitch - this.camPitch) * damp(2.5);
      }
    } else if (this.chute) {
      // skydiving / under the canopy: pulled well back and up so the canopy and the ground below are both in view
      const open = this.chute.phase === 'open' ? this.chute.k : 0;
      dist = 6 + 3.5 * open; pivotH = 1.2 + 2.2 * open; restPitch = 0.32 - 0.08 * open;
      if (this.camIdle > 0.6) {
        this.camYaw += angleDiff(this.camYaw, pl.h) * damp(1.6);
        this.camPitch += (restPitch - this.camPitch) * damp(2);
      }
    } else {
      // aiming: the character stands off to the left third, the crosshair has the right of the screen to itself;
      // per weapon (AIM_CAM): close over the shoulder for handguns, a bit further back for rifles / heavy weapons
      const ac = AIM_CAM[this.arsenal?.current ?? 'pistol'] ?? AIM_CAM.pistol;
      if (armed) this.aimCam = ac;
      const ak = this.aimCam;
      dist = lerp(3.3 * mult + 0.6 * R, zoom ? ak.zoom : ak.dist, A);
      pivotH = lerp(far ? 1.95 : close ? 1.5 : 1.55, ak.h, A);
      shoulder = lerp(close ? 0.45 : 0.32, ak.side, A);
      restPitch = lerp((far ? 0.25 : 0.13) - 0.03 * R, ak.pitch, A);
      if (!armed && this.camIdle > 1.1 && pl.speed > 1.5) {   // swing in behind the player while they keep moving
        this.camYaw += angleDiff(this.camYaw, pl.h) * damp(pl.speed > 5 ? 2.2 : 1.2);
        this.camPitch += (restPitch - this.camPitch) * damp(1.5);
      }
    }
    // hold V in a vehicle: look straight back (snaps, like glancing over your shoulder; the orbit is kept)
    const lookBack = !!v && this.introT < 0 && this.input.keys.has('v');
    const yawUse = this.camYaw + (lookBack ? Math.PI : 0);
    const cy0 = Math.cos(yawUse), sy0 = Math.sin(yawUse);
    const rx = -sy0, rz = cy0;   // camera right
    // pivot (what the camera orbits): springs, stiffer sideways so the player never drifts out of frame;
    // in a car it leads towards where the car is going (ahead, or behind when reversing)
    const look = v ? clamp(v.speed * 0.06, -1.8, 2) : 0;
    const tx = pl.x + rx * shoulder + Math.cos(pl.h) * look, tz = pl.z + rz * shoulder + Math.sin(pl.h) * look;
    const ty = pl.y + pivotH;
    if (!this.camInit) this.camPivot.set(tx, ty, tz);
    else {
      const kh = damp(v ? 24 : armed ? 45 : 30), kv = damp(v ? 10 : 16);
      this.camPivot.x += (tx - this.camPivot.x) * kh; this.camPivot.z += (tz - this.camPivot.z) * kh;
      this.camPivot.y += (ty - this.camPivot.y) * kv;
    }
    // boom length: grow back slowly, pull in fast when a wall is behind us
    const cp = Math.cos(this.camPitch), sn = Math.sin(this.camPitch);
    const bx = -cy0 * cp, by = sn, bz = -sy0 * cp;
    let free = dist;
    // vehicles near the boom (not your own): the camera must not end up inside a car / bus body
    const vs = this.camVehs; vs.length = 0;
    for (const o of this.traffic.vehicles) {
      if (o.dead || o.type === 'heli' && o.airborne) continue;
      if (Math.abs(o.x - this.camPivot.x) < dist + 7 && Math.abs(o.z - this.camPivot.z) < dist + 7) vs.push(o);
    }
    const carTop = (o: Vehicle) => o.y + ((o.group.children[0]?.userData.height as number | undefined) ?? (o.type === 'bus' ? 3.2 : o.type === 'truck' ? 3 : 1.6));
    for (let d = 0.6; d <= dist; d += 0.3) {
      const x = this.camPivot.x + bx * d, y = this.camPivot.y + by * d, z = this.camPivot.z + bz * d;
      if (y < 40 && this.world.wallAt(x, z)) { free = Math.max(0.7, d - 0.4); break; }
      let inCar = false;
      if (!v) for (const o of vs) {
        const top = carTop(o) + 0.25;
        if (y > top || y < o.y - 0.3) continue;
        const c = Math.cos(o.h), sn2 = Math.sin(o.h), lx = (x - o.x) * c + (z - o.z) * sn2, lz = -(x - o.x) * sn2 + (z - o.z) * c;
        if (Math.abs(lx) < o.halfL + 0.3 && Math.abs(lz) < o.halfW + 0.3) { inCar = true; break; }
      }
      if (inCar) { free = Math.max(0.7, d - 0.35); break; }
    }
    this.camDist += (free - this.camDist) * (free < this.camDist ? damp(25) : damp(2.5));
    if (!this.camInit) this.camDist = free;
    const cam = this.camera.position;
    cam.set(this.camPivot.x + bx * this.camDist, this.camPivot.y + by * this.camDist, this.camPivot.z + bz * this.camDist);
    // footsteps: a slight up-down bob and sway while running (very small: felt, not seen)
    if (!v && this.downT < 0 && pl.speed > 0.8) this.bobPhase += dt * (1.1 + pl.speed * 0.24) * Math.PI;
    this.bobAmp += ((!v && pl.speed > 0.8 ? (0.008 + 0.022 * R) * (1 - A * 0.8) : 0) - this.bobAmp) * damp(4);
    if (this.bobAmp > 1e-4) {
      const b = Math.sin(this.bobPhase * 2), sw = Math.sin(this.bobPhase);
      cam.y += b * this.bobAmp; cam.x += rx * sw * this.bobAmp * 0.6; cam.z += rz * sw * this.bobAmp * 0.6;
    }
    // never inside a car body (your own when backed against a wall, or one you reversed into): rise over its roof.
    // The lift is smoothed so a car passing the camera doesn't make the view jump.
    // (in a vehicle only: on foot the boom just shortens; lifting a short boom made a top-down view)
    let lift = 0;
    if (v) for (const o of vs) {
      if (o.type === 'heli' || o === v && v.type === 'heli') continue;
      const c = Math.cos(o.h), sn2 = Math.sin(o.h), lx = (cam.x - o.x) * c + (cam.z - o.z) * sn2, lz = -(cam.x - o.x) * sn2 + (cam.z - o.z) * c;
      const ox = Math.max(0, Math.abs(lx) - o.halfL), oz = Math.max(0, Math.abs(lz) - o.halfW), out = Math.hypot(ox, oz);
      if (out < 1.2) lift = Math.max(lift, carTop(o) + 0.35 + (1.2 - out) * 0.5 - cam.y);
    }
    if (lift > this.camLift) this.camLift = lift > this.camLift + 1.5 ? lift : this.camLift + (lift - this.camLift) * damp(30);
    else this.camLift += (lift - this.camLift) * damp(3);
    if (this.camLift > 0.01) cam.y += Math.max(0, Math.min(this.camLift, lift + 0.6));
    // cockpit cam (C, 3rd view): just above the front of the roof, looking down the road (V still looks back)
    this.hoodCam = !!v && close && v.type !== 'heli' && this.introT < 0;
    if (this.hoodCam && v) {
      const top = carTop(v);
      cam.set(v.x + v.dirX * v.halfL * 0.08, top + 0.12, v.z + v.dirZ * v.halfL * 0.08);
    }
    const ground = this.world.heightAt(cam.x, cam.z, pl.y) + 0.35;
    if (cam.y < ground) cam.y = ground;
    // indoors: keep the camera under the ceiling of the room it is in (and of the room the player is in)
    // (only when the player is under that ceiling: not when standing on the roof or flying over it)
    const pyNow = v ? v.y : pl.y;
    const c1 = this.world.ceilingAt(cam.x, cam.z), c2 = this.world.ceilingAt(this.camPivot.x, this.camPivot.z);
    const ceil = Math.min(c1 > pyNow + 1 ? c1 : Infinity, c2 > pyNow + 1 ? c2 : Infinity);
    if (cam.y > ceil - 0.45) cam.y = Math.max(ground, ceil - 0.45);
    this.camInit = true;
    this.camTarget.copy(this.camPivot);
    if (this.hoodCam) this.camTarget.set(cam.x + cy0 * 20, cam.y - 20 * Math.tan(Math.max(0.02, this.camPitch * 0.35)), cam.z + sy0 * 20);
    // cinematic opening shot: from the menu's aerial view, swoop down behind the player
    if (this.introT >= 0) {
      this.introT += dt;
      const T = 4.2, k = Math.min(1, this.introT / T), e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      const from = this.introFrom ?? new THREE.Vector3(pl.x - Math.cos(this.camYaw) * 30, pl.y + 18, pl.z - Math.sin(this.camYaw) * 30);
      const look = this.introLook ?? new THREE.Vector3(pl.x, pl.y, pl.z);
      // arc: rise a little above the straight line so the city stays in view on the way down
      const mid = Math.sin(e * Math.PI) * 25;
      cam.set(from.x + (cam.x - from.x) * e, from.y + (cam.y - from.y) * e + mid, from.z + (cam.z - from.z) * e);
      this.camTarget.copy(look).lerp(this.camPivot, Math.min(1, e * 1.15));
      if (k >= 1 || this.input.keys.size || this.input.fireHeld) { this.introT = -1; this.introFrom = null; this.introLook = null; this.camTarget.copy(this.camPivot); }
    }
    this.camera.lookAt(this.camTarget);
    if (A > 0.01) this.camera.rotateX(0.05 * A);
    if (this.hitJolt > 0.002) {
      // the view jerks away from the shot (roll + a small tip), so you feel which side it came from
      this.camera.rotateZ(this.hitSide * 0.045 * this.hitJolt);
      this.camera.rotateY(-this.hitSide * 0.02 * this.hitJolt);
      this.camera.rotateX(0.012 * this.hitJolt);
      this.hitJolt *= Math.exp(-dt * 11);
    }
    if (Math.abs(this.fireRoll) > 1e-4) { this.camera.rotateZ(this.fireRoll); this.fireRoll *= Math.exp(-dt * 12); }
    // shake: crashes, blasts, gunfire, and a light rumble at high speed. Smooth noise, so it rolls and thumps
    // instead of jittering from frame to frame.
    const spd = v ? Math.hypot(v.vx, v.vz) : 0;
    const sh = (this.effects?.shake ?? 0) * 0.07;
    if (sh > 0) {
      this.camera.position.x += shakeNoise(this.t, 1) * sh; this.camera.position.y += shakeNoise(this.t, 2) * sh;
      this.camera.rotateZ(shakeNoise(this.t, 3) * sh * 0.12);
      this.camera.rotateX(shakeNoise(this.t, 4) * sh * 0.05);
    }
    // road vibration through the car: a smooth fine buzz that grows with speed (much more on grass / rough paths),
    // never a random jitter; strongest in the close (bonnet) view
    if (v && !v.airborne && v.type !== 'heli' && spd > 6) {
      const rough = v.surface === 'grass' ? 2.6 : v.surface === 'path' ? 1.6 : 1;
      const vib = rough * 0.004 * Math.pow(Math.min(1.5, spd / 45), 1.6) * (this.camMode === 2 ? 1.6 : 1), T = this.t * Math.PI * 2;
      this.camera.position.y += vib * (Math.sin(T * 11) + 0.6 * Math.sin(T * 17.3 + 1));
      this.camera.position.x += vib * 0.5 * Math.sin(T * 7.1 + 2);
      this.camera.rotateZ(vib * 0.1 * Math.sin(T * 5.3));
    }
    const d = this.arsenal?.def;
    const fov = zoom && d ? (this.arsenal.current === 'sniper' ? this.arsenal.scopeFov : d.zoomFov) : v ? 60 + 10 * clamp((spd - 8) / 55, 0, 1) ** 1.2 : lerp(57 + 5 * R, 52, A);
    if (Math.abs(this.camera.fov - fov) > 0.05) { this.camera.fov += (fov - this.camera.fov) * damp(zoom ? 12 : 4); this.camera.updateProjectionMatrix(); }
    // shadow box follows the player, snapped to shadow-map texels so shadows don't shimmer
    const texel = (2 * SHADOW_R) / this.sun.shadow.mapSize.x;
    const sx = Math.round(pl.x / texel) * texel, sz = Math.round(pl.z / texel) * texel;
    this.sun.position.set(sx + this.sunOff.x, this.sunOff.y, sz + this.sunOff.z);
    this.sun.target.position.set(sx, 0, sz);
  }

  private buildDaySky() {
    const sky = new Sky(); sky.scale.setScalar(1000);
    const u = sky.material.uniforms;
    u.turbidity.value = 4; u.rayleigh.value = 1.3; u.mieCoefficient.value = 0.004; u.mieDirectionalG.value = 0.8;
    const dir = this.sunOff.clone().setY(0).normalize(), el = 38 * Math.PI / 180;   // same place as the light
    u.sunPosition.value.set(dir.x * Math.cos(el), Math.sin(el), dir.z * Math.cos(el));
    const sc = new THREE.Scene(); sc.add(sky);
    const rt = new THREE.WebGLCubeRenderTarget(512, { type: THREE.HalfFloatType });
    const cc = new THREE.CubeCamera(1, 2000, rt);
    const tm = this.renderer.toneMapping; this.renderer.toneMapping = THREE.NoToneMapping;
    cc.update(this.renderer, sc);
    this.renderer.toneMapping = tm;
    const pm = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pm.fromCubemap(rt.texture).texture;
    pm.dispose(); sky.geometry.dispose(); sky.material.dispose();
    this.skyBg = rt.texture;
    this.scene.background = rt.texture;
    this.scene.backgroundIntensity = DAYLIGHT.bg;
    this.scene.environmentIntensity = DAYLIGHT.env;
  }

  private updateAudio() {
    const v = this.player.vehicle;
    const eng = v ? (v.type === 'heli' ? v.rpm : v.engRpm) : -1;
    const cop = this.police.stars > 0 ? this.police.chasers.reduce((m, c) => Math.min(m, Math.hypot(c.x - this.player.x, c.z - this.player.z)), Infinity) : Infinity;
    const siren = cop < 300 ? 1 - cop / 300 : 0;
    let horn = !!v && this.input.horn;
    if (!horn) for (const o of this.traffic.vehicles) if (o.hornUntil > this.t && Math.hypot(o.x - this.player.x, o.z - this.player.z) < 40) { horn = true; break; }
    this.sound.update(this.t, eng, v ? v.type : '', siren, horn, v && v.type !== 'heli' ? { load: v.throttleNow, speed: v.speed, slip: v.slip, shifts: v.shifts } : undefined);
  }

  private hintText = '';
  private hint(text: string) {
    if (text === this.hintText) return;
    this.hintText = text;
    const el = $('hint');
    if (!el) return;
    if (text) el.textContent = text;
    el.classList.toggle('touch', this.input.touchMode);
    el.classList.toggle('show', !!text);
  }

  /** small message under the top bar for settings (sound, camera, day / night): not a big banner over the road */
  private toastUntil = 0;
  toast(text: string, secs = 1.4) {
    const el = $('toast');
    if (!el) return;
    el.textContent = text;
    el.classList.add('show');
    this.toastUntil = this.t + secs;
  }

  banner(text: string, secs: number, small = false, sub = '') {
    const el = $('banner');
    if (!el) return;
    el.textContent = text;
    if (sub) { const s2 = document.createElement('small'); s2.textContent = sub; el.appendChild(s2); }
    el.classList.toggle('small', small);
    el.classList.add('show');
    this.bannerUntil = this.t + secs;
  }

  private hud(dt: number) {
    const pl = this.player, v = pl.vehicle;
    if (!this.fpsEl) {
      const el = document.createElement('div');
      el.style.cssText = 'position:fixed;right:150px;bottom:6px;font:10px monospace;opacity:.6;color:#fff;background:rgba(0,0,0,.45);padding:3px 7px;border-radius:4px;z-index:5;pointer-events:none';
      document.body.appendChild(el); this.fpsEl = el;
    }
    // FPS / graphics card: hidden unless asked for (F3, or ?fps in the address); always shown as a warning when the
    // browser has hardware acceleration off (the one case the player needs to act on)
    if (this.input.tapped('f3')) this.showFps = !this.showFps;
    // phone button pad: on-foot / driving / flying sets (see globals.css)
    document.body.classList.toggle('driving', !!v);
    document.body.classList.toggle('flying', v?.type === 'heli');
    if (this.input.touchMode) document.querySelector('[data-k=aim]')?.classList.toggle('on', this.input.aimHeld);
    this.fpsEl.style.display = this.showFps || this.softwareGpu ? '' : 'none';
    if (Math.floor(this.t * 2) !== Math.floor((this.t - dt) * 2)) {
      const gpuShort = this.gpu.replace(/^ANGLE \(|\)$/g, '').split(',').slice(0, 2).join(',').slice(0, 48);
      this.fpsEl.textContent = `FPS ${Math.round(this.fps)} · ${this.gfx.preset.toUpperCase()} ${Math.round(this.pixelRatio * 100)}%${this.pacer.distant ? ' (far detail eased)' : ''} · ${gpuShort}${this.softwareGpu ? ' · HARDWARE ACCELERATION OFF' : ''}`;
      this.fpsEl.style.color = this.softwareGpu || this.fps < 25 ? '#ff7070' : '#fff';
    }
    this.hudT -= dt;
    if (this.bannerUntil && this.t > this.bannerUntil) { $('banner')?.classList.remove('show'); this.bannerUntil = 0; }
    if (this.toastUntil && this.t > this.toastUntil) { $('toast')?.classList.remove('show'); this.toastUntil = 0; }
    const sp = $('speed');
    if (sp) sp.textContent = String(Math.round((v ? Math.abs(v.speed) : pl.speed) * 3.6));
    if (this.hudT <= 0) {
      this.hudT = 0.4;
      const place = $('place');
      const name = this.world.placeName(pl.x, pl.z);
      if (place && name && place.textContent !== name) place.textContent = name;
      const vn = $('vehname');
      if (vn) vn.textContent = v ? v.name : 'On foot';
      const st = $('stars');
      if (st) {
        const s = this.police.stars;
        st.textContent = s ? '★'.repeat(s) + '☆'.repeat(5 - s) : '';
        st.classList.toggle('flash', s > 0 && (this.police.evadeT > 0.5 || this.police.respondT > 0));
        const call = $('copcall');
        if (call) call.textContent = s > 0 && this.police.respondT > 0 ? `Police on the way · ${Math.ceil(this.police.respondT)}s` : '';
      }
    }
    this.drawMinimap();
  }

  private drawMinimap() {
    const g = this.mm;
    if (!g) return;
    const W = g.canvas.width, R = W / 2;
    const w = this.world, pl = this.player;
    const k = (R / 260) * w.mmScale; // 260 m visible radius
    g.save();
    g.clearRect(0, 0, W, W);
    g.beginPath(); g.arc(R, R, R, 0, Math.PI * 2); g.clip();
    g.fillStyle = '#3b4245'; g.fillRect(0, 0, W, W);
    g.translate(R, R);
    g.rotate(-Math.PI / 2 - this.camYaw);
    g.scale(k, k);
    const ix = (pl.x - w.mmOrigin.x) / w.mmScale, iz = (pl.z - w.mmOrigin.z) / w.mmScale;
    g.drawImage(w.minimap, -ix, -iz);
    // police
    for (const c of this.traffic.vehicles) {
      if (c.type !== 'police' || c.dead) continue;
      const on = c.driver === 'police' && Math.floor(this.t * 4) % 2 === 0;
      g.fillStyle = c.driver === 'police' ? (on ? '#ff3030' : '#3060ff') : '#5070c0';
      g.beginPath(); g.arc((c.x - pl.x) / w.mmScale, (c.z - pl.z) / w.mmScale, 7 / k, 0, Math.PI * 2); g.fill();
    }
    g.restore();
    // armed people after you: red dots (on the rim if off the map), flashing big when they fire
    {
      const rot = -Math.PI / 2 - this.camYaw, c = Math.cos(rot), s = Math.sin(rot), sc = k / w.mmScale;
      for (const p of this.peds) {
        if (p.down !== 0 || p.dead || p.angryT <= 0 || !(p.armed || p.cop) || !p.gun?.visible) continue;
        const dx = (p.x - pl.x) * sc, dz = (p.z - pl.z) * sc;
        let sx = dx * c - dz * s, sy = dx * s + dz * c;
        const L = Math.hypot(sx, sy), lim = R - 7;
        if (L > lim) { sx *= lim / L; sy *= lim / L; }
        const fresh = this.t - p.firedAt < 0.5;
        g.fillStyle = '#ff2b2b'; g.strokeStyle = '#000'; g.lineWidth = 1.5;
        g.beginPath(); g.arc(R + sx, R + sy, fresh ? 6.5 : 4.5, 0, Math.PI * 2); g.fill(); g.stroke();
      }
    }
    // player arrow (always points along the player's heading relative to camera)
    g.save();
    g.translate(R, R);
    g.rotate(pl.h - this.camYaw - Math.PI / 2);
    g.fillStyle = '#ffffff'; g.strokeStyle = '#111'; g.lineWidth = 1.5;
    g.beginPath(); g.moveTo(9, 0); g.lineTo(-6, 6); g.lineTo(-3, 0); g.lineTo(-6, -6); g.closePath(); g.fill(); g.stroke();
    g.restore();
    g.fillStyle = '#fff'; g.font = 'bold 11px sans-serif'; g.textAlign = 'center';
    const nAng = -Math.PI / 2 - this.camYaw - Math.PI / 2; // north is -z
    g.fillText('N', R + Math.cos(nAng) * (R - 10), R + Math.sin(nAng) * (R - 10) + 4);
  }

  renderFrame(dt: number) {
    this.world?.estate?.update(this.t);
    // dynamic resolution (graphics setting): keep the frame rate smooth, down to 60 % of the chosen resolution
    // (frame pacer, quality.ts: judged on frame times)
    if (dt > 0 && this.gfx.dynamicRes) {
      const st = this.pacer.sample(dt, this.pixelRatio, { maxPR: this.maxPixelRatio, minPR: Math.max(0.35, this.maxPixelRatio * 0.6) });
      if (st) {
        if (st.pr !== this.pixelRatio) { this.pixelRatio = st.pr; this.renderer.setPixelRatio(st.pr); this.resize(); }
        this.applyDistant(st.distant);
      }
    }
    // matrices only for what can be drawn (three.js would redo every object in the scene, seen or not)
    this.scene.matrixWorldAutoUpdate = false;
    updateVisibleMatrices(this.scene);
    // live reflections: one face of the probe per frame, round you (or the menu camera)
    if (this.refl && dt > 0) {
      const pl = this.player, v = pl?.vehicle, c = this.camera.position;
      const at = this.menu || !pl ? { x: c.x, y: c.y, z: c.z } : v ? { x: v.x, y: v.y + 1.1, z: v.z } : { x: pl.x, y: pl.y + 1.5, z: pl.z };
      this.refl.update(this.scene, at.x, at.y, at.z, pl ? [pl.human.group, ...(v ? [v.group] : [])] : []);
      if ((this.reflAdoptT -= dt) <= 0) {
        this.reflAdoptT = 2;
        for (const o of this.traffic.vehicles) if (Math.hypot(o.x - at.x, o.z - at.z) < 150) this.refl.adopt(o.group);
      }
    }
    this.post.render(this.scene, this.camera, dt);
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.resize);
    this.input.dispose();
    this.sound.ctx?.close();
    this.refl?.dispose();
    this.post.dispose();
    this.renderer.dispose();
  }
}

/** Overlap of two vehicles' boxes (separating axis test): push normal from a to b, depth, contact point; or null. */
function boxVsBox(a: Vehicle, b: Vehicle): { nx: number; nz: number; pen: number; px: number; pz: number } | null {
  const A = { x: a.x, z: a.z, fx: Math.cos(a.h), fz: Math.sin(a.h), hl: a.halfL, hw: a.halfW };
  const B = { x: b.x, z: b.z, fx: Math.cos(b.h), fz: Math.sin(b.h), hl: b.halfL, hw: b.halfW };
  const dx = B.x - A.x, dz = B.z - A.z;
  if (dx * dx + dz * dz > (Math.hypot(A.hl, A.hw) + Math.hypot(B.hl, B.hw)) ** 2) return null;
  const axes = [[A.fx, A.fz], [-A.fz, A.fx], [B.fx, B.fz], [-B.fz, B.fx]];
  let best = Infinity, nx = 0, nz = 0;
  const ext = (o: typeof A, x: number, z: number) => o.hl * Math.abs(o.fx * x + o.fz * z) + o.hw * Math.abs(-o.fz * x + o.fx * z);
  for (const [x, z] of axes) {
    const dist = dx * x + dz * z, over = ext(A, x, z) + ext(B, x, z) - Math.abs(dist);
    if (over <= 0) return null;
    if (over < best) { best = over; const sg = dist >= 0 ? 1 : -1; nx = x * sg; nz = z * sg; }
  }
  // contact: the corners of each box that are inside the other (averaged); else the middle between them
  const corners = (o: typeof A) => [[1, 1], [1, -1], [-1, 1], [-1, -1]].map(([i, j]) => [o.x + o.fx * o.hl * i - o.fz * o.hw * j, o.z + o.fz * o.hl * i + o.fx * o.hw * j]);
  const inside = (o: typeof A, x: number, z: number) => { const ox = x - o.x, oz = z - o.z; return Math.abs(ox * o.fx + oz * o.fz) <= o.hl && Math.abs(-ox * o.fz + oz * o.fx) <= o.hw; };
  let px = 0, pz = 0, n = 0;
  for (const [x, z] of corners(B)) if (inside(A, x, z)) { px += x; pz += z; n++; }
  for (const [x, z] of corners(A)) if (inside(B, x, z)) { px += x; pz += z; n++; }
  if (n) { px /= n; pz /= n; } else { px = (A.x + B.x) / 2; pz = (A.z + B.z) / 2; }
  return { nx, nz, pen: best, px, pz };
}
