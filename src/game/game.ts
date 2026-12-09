import * as THREE from 'three';
import { loadAssets, sky as skyTex } from './materials';
import { loadVehicleModels, loadHumanModels, forceVariant, findArms, armIK, ArmRig, resetRig, orientHand, curlFingers, aimTorso } from './models';
import { Effects } from './fx';
import { Arsenal, loadGuns, npcGun, WEAPONS, WeaponId } from './weapons';
import { StreetProps } from './props';
import { loadTree, NearTrees } from './trees';
import { buildPlaceBoard, GiantFlag } from './signs';
import { World, MapData } from './world';
import { axisPoint, AXIS_ANGLE } from './landmarks';
import { Vehicle, VType } from './vehicles';
import { Human, Ped } from './people';
import { Traffic, Police } from './traffic';
import { Input } from './input';
import { Sound } from './audio';
import { angleDiff, clamp, cumulative, sampleAt } from './util';

interface Player { human: Human; x: number; z: number; y: number; h: number; vehicle: Vehicle | null; speed: number }

const $ = (id: string) => document.getElementById(id);

export class Game {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(62, 1, 0.5, 2600);
  sun = new THREE.DirectionalLight(0xfff7ec, 3.0);
  world!: World;
  traffic!: Traffic;
  police!: Police;
  input: Input;
  sound = new Sound();
  peds: Ped[] = [];
  player!: Player;
  private camTarget = new THREE.Vector3();
  private camInit = false;
  private pixelRatio = 1;
  private maxPixelRatio = 1;
  private fpsWin = { t: 0, frames: 0 };
  mobile: boolean;
  running = false;
  paused = false;
  t = 0;
  camYaw = 0; camPitch = 0.22; camIdle = 0; camMode = 0;
  private lookX = 0; private lookY = 0;
  private raf = 0;
  private last = 0;
  private hudT = 0;
  private crimeCooldown = 0;
  private bannerUntil = 0;
  private bustedT = -1;
  private mm: CanvasRenderingContext2D | null = null;
  fps = 0;
  effects!: Effects;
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

  constructor(public canvas: HTMLCanvasElement) {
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
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !this.lowGpu, powerPreference: 'high-performance' });
    this.maxPixelRatio = Math.min(devicePixelRatio, this.lowGpu ? 1 : 1.25);
    this.pixelRatio = this.maxPixelRatio;
    this.renderer.setPixelRatio(this.pixelRatio);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = !this.mobile;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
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

  async init(onProgress: (msg: string) => void) {
    onProgress('Loading the map of New Delhi…');
    const base = (process.env.NEXT_PUBLIC_BASE_PATH || '');
    const map: MapData = await (await fetch(`${base}/map.json`)).json();
    onProgress('Loading textures and sky…');
    await loadAssets(base, this.renderer, this.mobile);
    onProgress('Loading vehicles…');
    await Promise.all([loadVehicleModels(base), loadHumanModels(base), loadGuns(base), loadTree(base)]);
    onProgress('Building Kartavya Path…');
    await new Promise((r) => setTimeout(r, 30));
    this.setupScene();
    this.world = new World(map, this.scene, { trees: this.lowGpu ? 9000 : 15000 });
    this.world.cullScale = this.lowGpu ? 0.9 : 1.2;
    this.camera.far = this.lowGpu ? 1600 : 2100; this.camera.updateProjectionMatrix();
    this.traffic = new Traffic(this.world, this.scene, this.mobile ? 28 : 44);
    this.police = new Police(this.world, this.traffic);
    this.setupPlayer();
    this.effects = new Effects(this.scene);
    this.props = new StreetProps(this.world, this.start0.x, this.start0.z, this.mobile ? 900 : this.lowGpu ? 1600 : 2600);
    this.scene.add(this.props.group);
    this.nearTrees = new NearTrees(this.world.treeGrid, this.world.treeCell, this.mobile ? 60 : this.lowGpu ? 120 : 220);
    this.scene.add(this.nearTrees.group);
    this.flag = new GiantFlag(this.world, -952, -2210);   // Central Park, Connaught Place
    // keep the view from the start to the flag clear (no tree right in front of it)
    this.world.clearTrees(this.start0.x, this.start0.z, -952, -2210, 9);
    this.world.clearTrees(-952, -2210, -952, -2210, 16);
    this.scene.add(this.flag.group);
    this.arsenal = new Arsenal(this.scene, {
      world: this.world, effects: this.effects, peds: this.peds, vehicles: this.traffic.vehicles, player: this.player,
      sound: this.sound,
      onShot: (x, z) => this.onShot(x, z),
      onKill: (k, x, z) => this.onKill(k, x, z),
      hurtPlayer: (d, x, z) => this.hurtPlayer(d, x, z),
      hitOccupant: (v, d, head, x, y, z, dx, dz) => this.hitOccupant(v, d, head, x, y, z, dx, dz),
    });
    this.arms = this.player.human.real ? findArms(this.player.human.real.root) : null;
    this.buildWeaponUi();
    this.traffic.populate(this.player.x, this.player.z);
    const wantedPeds = this.pedTarget;
    for (let i = 0; i < 600 && this.peds.length < wantedPeds; i++) this.addPed(6, i < 300 ? 70 : 160);
    this.mm = (($('minimap') as HTMLCanvasElement | null)?.getContext('2d')) ?? null;
    this.renderer.compile(this.scene, this.camera);
    this.updateCamera(0);
    this.renderFrame(0);
    onProgress('Ready');
    (window as unknown as { __game: Game }).__game = this;
  }

  private setupScene() {
    // real sky photo (CC0 HDRI) as background + image-based lighting
    const haze = new THREE.Color(0xb7cbe0);
    this.scene.fog = new THREE.Fog(haze, 380, this.lowGpu ? 1600 : 2200);
    if (skyTex) {
      this.scene.background = skyTex;
      this.scene.environment = skyTex;
      this.scene.backgroundIntensity = 1.0;
      this.scene.environmentIntensity = 1.0;
    } else this.scene.background = haze;
    const hemi = new THREE.HemisphereLight(0xd6e8ff, 0x5c5f55, 0.45);
    this.scene.add(hemi);
    this.sun.position.set(140, 160, 80);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(this.lowGpu ? 1024 : 2048, this.lowGpu ? 1024 : 2048);
    const sc = this.sun.shadow.camera;
    sc.left = -80; sc.right = 80; sc.top = 80; sc.bottom = -80; sc.near = 10; sc.far = 500;
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.03;
    this.scene.add(this.sun, this.sun.target);
  }

  /** Start: Connaught Place, on the Inner Circle pavement, beside a parked car and an auto. */
  private start0 = { x: 0, z: 0, h: 0 };
  private findStart() {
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
        const sm = sampleAt(r.p, r.cum, r.s0 + along), off = r.w / 2 - 1.3;
        x = sm.x + sm.dz * off; z = sm.z - sm.dx * off; h = Math.atan2(sm.dz, sm.dx);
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
      this.scene.add(buildPlaceBoard(this.world, { x: bx, z: bz, fx: fx / l, fz: fz / l }));
      // first view: the board and the giant flag over Central Park both in frame, looking up a little
      const toBoard = Math.atan2(-fz, -fx), toFlag = Math.atan2(-2210 - st.z, -952 - st.x);
      this.camYaw = toBoard + angleDiff(toBoard, toFlag) * 0.55;
      this.camPitch = 0.02;
      this.player.h = this.camYaw;
    }
    forceVariant(0); park(4, 'sport');   // open-roof Lamborghini right next to the player
    park(-4.5, 'auto');
    park(14, 'bike');
    park(-14, 'car');
  }

  private addPed(minD: number, maxD: number) {
    const p = new Ped();
    if (!p.spawn(this.world, this.player.x, this.player.z, minD, maxD)) return;
    this.peds.push(p);
    this.scene.add(p.human.group);
    p.sync();
  }

  /* Menu background: the live city (traffic, people) seen from a slow aerial orbit around Connaught Place. */
  private menu = false;
  private menuT = 0;
  private menuCam() {
    const C = { x: -952, z: -2210 };
    const a = 0.9 + this.menuT * 0.045, R = 235 + Math.sin(this.menuT * 0.11) * 45;
    this.camera.position.set(C.x + Math.cos(a) * R, 62 + Math.sin(this.menuT * 0.13) * 22, C.z + Math.sin(a) * R);
    this.camera.lookAt(C.x + Math.cos(a + 0.5) * 40, 6, C.z + Math.sin(a + 0.5) * 40);
  }
  attract() {
    if (this.running || this.menu) return;
    this.menu = true;
    document.body.classList.add('menu');
    this.last = performance.now();
    const loop = (now: number) => {
      if (!this.menu) return;
      this.raf = requestAnimationFrame(loop);
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      this.menuT += dt; this.t += dt;
      const pl = this.player;
      this.traffic.update(dt, pl.x, pl.z, this.peds.filter((p) => p.down === 0), this.t);
      this.updatePeds(dt);
      for (const v of this.traffic.vehicles) v.sync(this.t);
      this.menuCam();
      Vehicle.cam.x = this.camera.position.x; Vehicle.cam.z = this.camera.position.z;
      this.flag?.update(this.t);
      this.nearTrees?.update(dt, this.camera.position.x, this.camera.position.z);
      this.world.update(this.camera.position.x, this.camera.position.z);
      const texel = 160 / 2048, sx = Math.round(this.camera.position.x / texel) * texel, sz = Math.round(this.camera.position.z / texel) * texel;
      this.sun.position.set(sx + 140, 160, sz + 80); this.sun.target.position.set(sx, 0, sz);
      this.renderFrame(dt);
    };
    this.raf = requestAnimationFrame(loop);
  }

  start() {
    if (this.menu) {   // fly from the menu view down to the player
      this.menu = false;
      cancelAnimationFrame(this.raf);
      this.introFrom = this.camera.position.clone();
      this.introLook = new THREE.Vector3(-952, 6, -2210);
    }
    document.body.classList.remove('menu');
    this.watchLock();
    this.lockMouse();
    this.sound.start();
    if (this.introT < 0) { this.introT = 0; this.banner('Connaught Place', 5, false, 'कनॉट प्लेस · New Delhi'); }
    this.running = true;
    this.last = performance.now();
    const loop = (now: number) => {
      this.raf = requestAnimationFrame(loop);
      const dt = Math.min(0.1, (now - this.last) / 1000);
      this.last = now;
      const realDt = Math.max(1e-3, (now - (this.lastRaw || now)) / 1000) || 0.016; this.lastRaw = now;
      this.fps = this.fps * 0.9 + (1 / realDt) * 0.1;
      if (this.input.hit('pause')) this.setPaused(!this.paused);
      if (!this.paused) this.step(dt);
      this.input.endFrame();
    };
    this.raf = requestAnimationFrame(loop);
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

  setPaused(p: boolean) {
    this.paused = p;
    if (!p) this.lockMouse(); else if (document.pointerLockElement) document.exitPointerLock();
    $('pause')?.classList.toggle('hidden', !p);
    if (p) this.sound.ctx?.suspend(); else this.sound.ctx?.resume();
  }

  /* ------------------------------------------------------------ frame */

  step(dt: number) {
    this.t += dt;
    const inp = this.input;
    const pl = this.player;
    if (inp.hit('mute')) this.banner(this.sound.toggleMute() ? 'SOUND OFF' : 'SOUND ON', 0.8);
    if (inp.hit('cam')) this.camMode = (this.camMode + 1) % 3;
    // smoothed mouse look: input goes into a small buffer that is played out over ~40 ms (no jitter, no lag feel)
    this.lookX += inp.camYawDelta; this.lookY += inp.camPitchDelta;
    const lk = 1 - Math.exp(-dt * 28), ax = this.lookX * lk, ay = this.lookY * lk;
    this.lookX -= ax; this.lookY -= ay;
    this.camYaw += ax;
    this.camPitch = clamp(this.camPitch + ay, this.arsenal?.current && !this.player.vehicle ? -0.75 : -0.35, 1.25);
    if (inp.camYawDelta || inp.camPitchDelta || Math.abs(this.lookX) > 1e-4) this.camIdle = 0; else this.camIdle += dt;
    this.crimeCooldown -= dt;

    if (this.downT >= 0) {
      this.downT += dt;
      pl.human.lieDown(this.downT);
      if (this.downT > 3.5) { this.downT = -1; this.playerHp = 100; pl.human.standUp(); this.respawn(); }
    } else if (this.bustedT >= 0) {
      this.bustedT += dt;
      if (this.bustedT > 2.6) this.respawn();
    } else if (pl.vehicle) this.updateDriving(dt);
    else this.updateOnFoot(dt);

    const obstacles: { x: number; z: number }[] = [{ x: pl.x, z: pl.z }];
    for (const p of this.peds) if (p.down === 0) obstacles.push(p);
    this.traffic.update(dt, pl.x, pl.z, obstacles, this.t);
    // parked / abandoned vehicles coast to a stop
    // road rage: a driver you rammed comes after you, then gets out
    for (const v of this.traffic.vehicles) if (v.rageT > 0 && v.driver === 'ai' && !v.ai && !v.dead) {
      v.rageT -= dt;
      if (Math.floor(v.rageT * 2) !== Math.floor((v.rageT + dt) * 2)) v.hornUntil = this.t + 0.35;
      this.police.pursue(v, pl.x, pl.z, dt, Math.random() < dt, true);
      if (v.rageT <= 0 || v.wrecked) { v.rageT = 0; v.setDriver(null); this.ejectDriver(v, Math.random() < 0.6); }
    }
    // parked / abandoned vehicles coast to a stop; one whose driver was shot rolls on, drifting off line
    for (const v of this.traffic.vehicles) if (!v.driver && !v.dead && (Math.hypot(v.vx, v.vz) > 0.05 || Math.abs(v.w) > 0.02 || v.airborne || v.roll || v.pitch)) {
      const im = v.occDead ? v.drive(dt, 0, 0, v.deadSteer, false, this.world, true) : v.drive(dt, 0, 1, 0, false, this.world, true);
      if (im > 6) this.crashFx(v, im);
      this.vehicleVsProps(v);
    }

    const res0 = this.police.update(dt, pl.x, pl.z, pl.vehicle ? Math.abs(pl.vehicle.speed) : 99, this.t);
    const res = this.updateCops(dt) ?? res0;
    if (res === 'busted' && this.bustedT < 0) { this.bustedT = 0; this.banner('BUSTED', 2.6); this.sound.beep(220, 0.5); }
    if (res === 'evaded') { this.banner('LOST THEM', 1.8); this.sound.beep(1200, 0.15); }

    this.vehicleCollisions();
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
    Vehicle.cam.x = this.camera.position.x; Vehicle.cam.z = this.camera.position.z;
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
    // jog by default, Shift = sprint; aiming = slower
    const top = armed ? (inp.run ? 4.6 : 2.3) : inp.run ? 6.4 : 3.6;
    if (l > 0.1) { const k = Math.hypot(mx, mz); mx = (mx / k) * top * l; mz = (mz / k) * top * l; } else { mx = 0; mz = 0; }
    // momentum: accelerate towards the wanted velocity, slower to change direction when sprinting
    const dvx = mx - this.pvx, dvz = mz - this.pvz, dv = Math.hypot(dvx, dvz);
    const acc = (l > 0.1 ? 16 : 13) * (Math.hypot(this.pvx, this.pvz) > 5 ? 0.6 : 1);
    const step = Math.min(dv, acc * dt);
    if (dv > 1e-4) { this.pvx += (dvx / dv) * step; this.pvz += (dvz / dv) * step; }
    const spd = Math.hypot(this.pvx, this.pvz);
    const h0 = pl.h;
    if (armed) pl.h += angleDiff(pl.h, this.camYaw + (this.arsenal.def?.twoHand && this.arsenal.current !== 'rpg' ? 0.42 : 0)) * Math.min(1, dt * 18);   // strafe; rifles: bladed stance
    else if (spd > 0.3) {
      const want = Math.atan2(this.pvz, this.pvx);
      const maxTurn = (spd > 5 ? 5.5 : 9) * dt;                                // rate-limited turning
      pl.h += clamp(angleDiff(pl.h, want), -maxTurn, maxTurn);
    }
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
    pl.y = this.world.heightAt(pl.x, pl.z, pl.y);
    pl.human.animate(dt, pl.speed);

    const near = this.nearestVehicle(6.5);
    // someone right next to you: you can become them
    let who: Ped | null = null, wd = 2.6;
    for (const p of this.peds) {
      if (p.down > 0 || p.cop || p.angryT > 0) continue;
      const d = Math.hypot(p.x - pl.x, p.z - pl.z);
      if (d < wd) { wd = d; who = p; }
    }
    this.hint(near ? `${inp.touchMode ? 'ENTER' : 'E'} — get in the ${near.name}` : who && !inp.touchMode ? `T — play as ${who.name} (${who.roleLabel})` : '');
    if (inp.hit('enter') && near) this.enterVehicle(near);
    else if (who && inp.tapped('t')) this.switchTo(who);
  }

  private updateDriving(dt: number) {
    const pl = this.player, v = pl.vehicle!, inp = this.input;
    const { f, r } = inp.axes();
    // W = gas, S = brake then reverse, Space = handbrake (drift)
    const impact = v.drive(dt, Math.max(0, f), Math.max(0, -f), r, inp.brake, this.world);
    if (impact > 3) this.crashFx(v, impact);
    this.vehicleVsProps(v);
    pl.x = v.x; pl.z = v.z; pl.y = v.y; pl.h = v.h; pl.speed = Math.abs(v.speed);
    // tyre smoke while drifting / burnouts
    if (v.slip > 0.4 && Math.random() < dt * 30) {
      for (const sd of [-1, 1]) this.effects?.tyreSmoke(v.x - Math.cos(v.h) * v.spec.halfLen * 0.7 - Math.sin(v.h) * 0.8 * sd, v.y + 0.2, v.z - Math.sin(v.h) * v.spec.halfLen * 0.7 + Math.cos(v.h) * 0.8 * sd, v.vx, v.vz);
    }
    this.hint(Math.abs(v.speed) < 4 && this.t % 6 < 2.5 ? `${inp.touchMode ? 'ENTER' : 'E'} — get out` : '');
    if (inp.hit('enter') && Math.abs(v.speed) < 5) this.exitVehicle();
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
        this.arsenal?.damageVehicle(v, 3);
      });
      if (r.blocked) {
        const vn = v.vx * r.nx + v.vz * r.nz;
        if (vn < 0) { v.vx -= r.nx * vn * 1.2; v.vz -= r.nz * vn * 1.2; }
        v.x += r.nx * 0.05; v.z += r.nz * 0.05;
      }
    }
  }

  /** Crash feedback: sound, shake, sparks, damage. */
  private crashFx(v: Vehicle, impact: number, x = v.x, z = v.z) {
    if (this.t - v.lastImpact < 0.25) return;
    v.lastImpact = this.t;
    this.sound.crash(impact);
    if (v === this.player.vehicle && this.effects) this.effects.shake = Math.max(this.effects.shake, Math.min(0.8, impact * 0.05));
    this.effects?.impact(x, v.y + 0.7, z, impact > 8);
    if (impact > 7 && this.arsenal) this.arsenal.damageVehicle(v, (impact - 7) * 7);
    if (impact > 13 && Math.random() < 0.45 && v.puncture(x, z)) this.sound.pop();
    // crumple where it hit; a hard one breaks the glass
    if (impact > 5) v.dent(x, v.y + 0.6, z, (impact - 5) * 0.012);
    if (impact > 16) { v.smashGlass(); this.effects?.glass(x, v.y + 1.1, z, 1); }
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
    if (byPlayer && r < 0.2 + 0.5 * v.aggr && !v.wrecked) { v.rageT = 9 + 6 * v.aggr; v.hornUntil = this.t + 1; return; }   // stays in, comes after you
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

  private copBustT = 0;
  /** Police on foot: officers get out of a stopped patrol car, arrest you (1 star, unarmed) or shoot,
      and get back in to chase when you get away. */
  private updateCops(dt: number): 'busted' | null {
    const pl = this.player, pol = this.police;
    const shootMode = pol.stars >= 2 || !!this.arsenal?.current;
    for (const v of pol.chasers) {
      const d = Math.hypot(v.x - pl.x, v.z - pl.z);
      const crew = this.peds.filter((p) => p.copCar === v && !p.dead);
      if (!v.deployed && pol.respondT <= 0 && d < 32 && Math.hypot(v.vx, v.vz) < 6 && (!pl.vehicle || Math.abs(pl.vehicle.speed) < 8)) {
        v.deployed = true;
        for (const side of [1, -1]) {
          const p = new Ped();
          const sx = -Math.sin(v.h) * 1.8 * side, sz = Math.cos(v.h) * 1.8 * side;
          if (!p.placeAt(this.world, v.x + sx, v.z + sz)) continue;
          p.x = v.x + sx; p.z = v.z + sz; p.h = v.h; p.cop = true; p.armed = true; p.brave = true; p.hp = 150; p.copCar = v;
          p.angryT = 99;
          this.peds.push(p); this.scene.add(p.human.group); p.sync();
        }
      } else if (v.deployed && (d > 85 || (pl.vehicle && Math.abs(pl.vehicle.speed) > 14 && d > 40))) {
        // you got away: the officers get back in and the chase goes on (a car whose crew is down stays empty)
        const allUp = crew.length > 0 && crew.every((p) => p.down === 0);
        for (const p of crew) if (p.down === 0) p.dead = true;
        if (allUp) v.deployed = false; else v.setDriver(null);
      }
    }
    let near = Infinity;
    for (const p of this.peds) {
      if (!p.cop || p.down > 0) continue;
      if (pol.stars === 0) { p.angryT = 0; p.keepDist = 1.15; continue; }
      p.angryT = 99; p.keepDist = shootMode ? 9 : 1.3;
      near = Math.min(near, Math.hypot(p.x - pl.x, p.z - pl.z));
    }
    // arrest: an officer right next to you while you stand still on foot
    if (!pl.vehicle && near < 1.9 && Math.hypot(this.pvx, this.pvz) < 1.5 && this.bustedT < 0) {
      this.copBustT += dt;
      if (this.copBustT > 1.6) { this.copBustT = 0; return 'busted'; }
    } else this.copBustT = Math.max(0, this.copBustT - dt);
    return null;
  }

  /** Armed NPC (police officer or a rich, strong type) holding a hostile stance: aims and shoots at the player. */
  private updateShooter(p: Ped, dt: number, d: number) {
    const pl = this.player;
    const hostile = p.angryT > 0 && p.down === 0 && this.downT < 0 && p.human.group.visible;
    if (!hostile) { if (p.gun) p.gun.visible = false; return; }
    if (!p.gun) {
      p.gun = npcGun(p.cop && this.police.stars >= 3 && Math.random() < 0.5 ? 'ak' : 'pistol');
      p.gun.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
      this.scene.add(p.gun);
    }
    p.gun.visible = true;
    const tgtY = pl.vehicle ? pl.vehicle.y + 1.0 : pl.y + 1.3;
    const root = p.human.real?.root;
    let rig = root ? this.pedRigs.get(p) : null;
    if (root && rig === undefined) { rig = findArms(root); this.pedRigs.set(p, rig); }
    p.human.group.updateMatrixWorld(true);
    const W = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3());
    const sh = rig ? W(rig.ua) : new THREE.Vector3(p.x, p.y + 1.4, p.z);
    const dir = new THREE.Vector3(pl.x - sh.x, tgtY - sh.y, pl.z - sh.z).normalize();
    const right = new THREE.Vector3(-dir.z, 0, dir.x).normalize();
    const hand = sh.clone().addScaledVector(dir, 0.5).addScaledVector(right, -0.1);
    if (rig) {   // two-hand grip pointed at the player
      const down = new THREE.Vector3(0, -1, 0);
      armIK(rig.ua, rig.fa, rig.hand, hand, down.clone().addScaledVector(right, 0.9), 1);
      if (rig.lua && rig.lfa && rig.lhand) armIK(rig.lua, rig.lfa, rig.lhand, hand.clone().addScaledVector(right, -0.04).addScaledVector(dir, -0.03), down.clone().addScaledVector(right, -0.6), 1);
      p.human.group.updateMatrixWorld(true);
      hand.copy(W(rig.hand));
    }
    const yaw = Math.atan2(dir.z, dir.x), pitch = -Math.asin(clamp(dir.y, -1, 1));
    p.gun.position.copy(hand).addScaledVector(dir, 0.07).add(new THREE.Vector3(0, 0.04, 0));
    p.gun.rotation.set(0, -yaw, -pitch, 'YZX');
    // fire (an officer at one star with an unarmed suspect only arrests)
    p.shootCool -= dt;
    if (p.shootCool > 0 || d > 45 || (p.cop && this.police.stars < 2 && !this.arsenal.current)) return;
    for (let s = 3; s < d - 1; s += 3) if (this.world.solidAt(p.x + (pl.x - p.x) * s / d, p.z + (pl.z - p.z) * s / d, 0)) { p.shootCool = 0.4; p.pushIn = 2.5; return; }   // no clear shot: move up
    p.shootCool = (p.cop ? 0.6 : 0.9) + Math.random() * 0.8;
    const mz = p.gun.position.clone().addScaledVector(dir, 0.2);
    const pspd = pl.vehicle ? Math.abs(pl.vehicle.speed) : Math.hypot(this.pvx, this.pvz);
    const hit = Math.random() < clamp((p.cop ? 0.55 : 0.45) - d * 0.01 - pspd * 0.025, 0.08, 0.6);
    const tx = pl.x + (hit ? 0 : (Math.random() - 0.5) * 3), ty = tgtY + (hit ? 0 : (Math.random() - 0.3) * 1.4), tz = pl.z + (hit ? 0 : (Math.random() - 0.5) * 3);
    this.effects.muzzle(mz.x, mz.y, mz.z, dir.x, dir.y, dir.z, false);
    this.effects.tracer(mz.x, mz.y, mz.z, tx, ty, tz);
    if (d < 90) this.sound.shot('pistol');
    if (hit) { if (pl.vehicle) this.arsenal.damageVehicle(pl.vehicle, 5); this.hurtPlayer(pl.vehicle ? 4 : 9, p.x, p.z); }
    else this.effects.impact(tx, Math.max(0.1, ty - 1), tz);
  }

  private pedRigs = new WeakMap<Ped, ArmRig | null>();
  /** Hands up when held at gunpoint, a swing when punching. */
  private posePed(p: Ped) {
    const up = p.surrenderT > 0, punch = p.angryT > 0 && p.hitCool > 0.6;
    if (!up && !punch) return;
    const root = p.human.real?.root; if (!root) return;
    let rig = this.pedRigs.get(p);
    if (rig === undefined) { rig = findArms(root); this.pedRigs.set(p, rig); }
    if (!rig) return;
    p.human.group.updateMatrixWorld(true);
    const W = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3());
    const fwd = new THREE.Vector3(Math.cos(p.h), 0, Math.sin(p.h)), right = new THREE.Vector3(-Math.sin(p.h), 0, Math.cos(p.h));
    const UP = new THREE.Vector3(0, 1, 0), down = UP.clone().negate();
    if (up) {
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

  enterVehicle(v: Vehicle) {
    this.pvx = 0; this.pvz = 0;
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
    v.setDriver('player');
    pl.vehicle = v;
    this.hint('');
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
  }

  /* ------------------------------------------------------------ weapons */

  private buildWeaponUi() {
    const mk = (id: string, html = '') => { const e = document.createElement('div'); e.id = id; e.innerHTML = html; document.body.appendChild(e); this.ui[id] = e; return e; };
    mk('xhair', '<i></i><i></i><i></i><i></i><b></b>');
    mk('scope');
    mk('hurt');
    // top right: current weapon + ammo, and the 0-4 weapon slots
    const slots = [['0', 'Fists'], ...(Object.keys(WEAPONS) as WeaponId[]).map((id) => [WEAPONS[id].key, WEAPONS[id].name.replace('Rocket launcher', 'RPG')])];
    mk('wpanel', `<div id="wname">Fists</div><div id="wammo"></div><div id="wslots">${slots.map(([k, n]) => `<span data-k="${k}"><kbd>${k}</kbd>${n}</span>`).join('')}</div>`);
    // bottom left, under the map: health + vehicle condition
    mk('bars', '<div class="bar hp"><b></b><em>HEALTH</em></div><div class="bar veh"><b></b><em>VEHICLE</em></div>');
    // always-on controls guide (right side, changes with what you are doing). G hides it.
    mk('guide');
  }

  private guideMode = '';
  private updateHud() {
    const ars = this.arsenal, pl = this.player, v = pl.vehicle, ui = this.ui;
    const id = ars.current;
    document.getElementById('wname')!.textContent = id ? WEAPONS[id].name : v ? v.name : 'Fists';
    const ammo = document.getElementById('wammo')!;
    ammo.textContent = id ? (ars.reloadT > 0 ? (id === 'grenade' ? 'GETTING GRENADE…' : 'CHANGING MAG…') : `${ars.ammo[id]} / ∞`) : '';
    ammo.classList.toggle('low', !!id && ars.ammo[id] <= Math.ceil(WEAPONS[id].mag * 0.2));
    for (const sp of ui.wpanel.querySelectorAll('span')) sp.classList.toggle('on', (sp as HTMLElement).dataset.k === (id ? WEAPONS[id].key : '0'));
    const hp = ui.bars.querySelector('.hp') as HTMLElement, vb = ui.bars.querySelector('.veh') as HTMLElement;
    (hp.firstChild as HTMLElement).style.width = `${clamp(this.playerHp, 0, 100)}%`;
    (hp.lastChild as HTMLElement).textContent = `HEALTH ${Math.max(0, Math.round(this.playerHp))}`;
    hp.classList.toggle('low', this.playerHp < 35);
    vb.classList.toggle('hidden', !v);
    if (v) {
      (vb.firstChild as HTMLElement).style.width = `${clamp((v.hp / v.maxHp) * 100, 0, 100)}%`;
      (vb.lastChild as HTMLElement).textContent = `${v.name.toUpperCase()} ${Math.max(0, Math.round(v.hp))}`;
      vb.classList.toggle('low', v.hp < v.maxHp * 0.3);
    }
    if (this.input.tapped('g')) ui.guide.classList.toggle('hidden');
    const mode = this.input.touchMode ? 'touch' : v ? 'drive' : id ? `gun-${id}` : 'foot';
    if (mode !== this.guideMode) {
      this.guideMode = mode;
      const row = (k: string, t: string) => `<div><kbd>${k}</kbd><span>${t}</span></div>`;
      const common = row('1 2 3 4 5', 'Pistol · AK-47 · Sniper · RPG · Grenade') + row('0 / Q', 'Fists / next weapon');
      ui.guide.innerHTML = mode === 'touch' ? '' : mode === 'drive'
        ? row('W / S', 'Gas / brake, reverse') + row('A / D', 'Steer') + row('SPACE', 'Handbrake · drift') + row('H', 'Horn') + row('E', 'Get out') + row('MOUSE', 'Look around') + row('C', 'Camera distance') + row('G', 'Hide this guide')
        : mode === 'foot'
          ? row('W A S D', 'Move (camera direction)') + row('SHIFT', 'Sprint') + row('E', 'Get in vehicle') + row('T', 'Play as the person next to you') + row('MOUSE', 'Look around') + common + row('ESC', 'Pause') + row('G', 'Hide this guide')
          : mode === 'gun-grenade' ? row('RIGHT MB', 'Show throw arc (hold)') + row('LEFT MB', 'Throw grenade') + row('SHIFT', 'Sprint') + common + row('E', 'Get in vehicle') + row('G', 'Hide this guide')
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
      for (const id of Object.keys(WEAPONS) as WeaponId[]) if (inp.tapped(WEAPONS[id].key)) ars.select(id);
      if (inp.tapped('q')) ars.cycle(1);
      if (inp.tapped('0') && ars.current) ars.select(null);
      if (inp.tapped('r')) ars.reload();
    } else if (ars.current) ars.select(null);
    const armed = onFoot && !!ars.current;
    const fireTap = inp.tapped('mouse0'), fireHeld = inp.fireHeld;
    if ((fireTap || inp.aimHeld) && !this.paused) this.lockMouse();
    // aim ray through the crosshair
    this.camera.updateMatrixWorld();
    this.camRay.origin.copy(this.camera.position);
    this.camera.getWorldDirection(this.camRay.direction);
    this.camRay.origin.addScaledVector(this.camRay.direction, 2.2);   // start in front of the player
    // GTA-style: gun lowered while moving around, raised while aiming (right mouse) or just after firing
    if (armed && fireTap) this.lastShotT = this.t;
    this.aiming = armed && (inp.aimHeld || this.t - this.lastShotT < 1.2 || (fireHeld && !!ars.def?.auto));
    this.aimK += ((this.aiming ? 1 : 0) - this.aimK) * Math.min(1, dt * 14);
    this.holdK += ((armed ? 1 : 0) - this.holdK) * Math.min(1, dt * 10);
    const d = ars.def;
    if (this.arms) resetRig(this.arms);
    if (d && armed) {
      pl.human.group.updateMatrixWorld(true);
      const aimDir = this.camRay.direction.clone();
      // lowered: barrel down in front of the body (low ready); aimed: along the crosshair ray
      const fwd = new THREE.Vector3(Math.cos(pl.h), 0, Math.sin(pl.h));
      const low = d.twoHand ? (ars.current === 'rpg' ? 0.3 : 0.55) : 0.95;
      const lowDir = fwd.clone().multiplyScalar(Math.cos(low)).add(new THREE.Vector3(0, -Math.sin(low), 0));
      const dir = lowDir.lerp(aimDir, this.aimK).normalize();
      const yaw = Math.atan2(dir.z, dir.x), pitch = -Math.asin(clamp(dir.y, -1, 1));
      const right = new THREE.Vector3(-Math.sin(yaw), 0, Math.cos(yaw));
      if (this.arms) {
        const A = this.arms;
        // chest + head follow the aim (and twist back from the bladed rifle stance)
        const twist = angleDiff(pl.h, Math.atan2(aimDir.z, aimDir.x));
        const aimPitch = -Math.asin(clamp(aimDir.y, -1, 1));
        aimTorso(A, new THREE.Vector3(-Math.sin(pl.h), 0, Math.cos(pl.h)), aimPitch * 0.8, -twist * 0.75, this.aimK);
      }
      const W = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3());
      const shR = this.arms ? W(this.arms.ua) : new THREE.Vector3(pl.x, pl.y + 1.45, pl.z).addScaledVector(right, 0.2);
      const shL = this.arms?.lua ? W(this.arms.lua) : shR.clone().addScaledVector(right, -0.36);
      const pose = ars.holdPose(shR, shL, dir, right, this.aimK);
      if (this.arms) {
        const A = this.arms, down = new THREE.Vector3(0, -1, 0), k = this.holdK;
        armIK(A.ua, A.fa, A.hand, pose.rh, down.clone().addScaledVector(right, 0.9), k);
        orientHand(A.fa, A.hand, A.fingers.r, pose.rPalm, pose.rDir, k, -1);
        if (A.lua && A.lfa && A.lhand) {
          armIK(A.lua, A.lfa, A.lhand, pose.lh, down.clone().addScaledVector(right, -0.5), k);
          orientHand(A.lfa, A.lhand, A.fingers.l, pose.lPalm, pose.lDir, k, 1);
        }
        // the hands may fall short of their targets (arm length): put the gun where the right hand really is
        const rReal = W(A.hand);
        pose.center.add(rReal.sub(pose.rh).multiplyScalar(k));
        curlFingers(A.hand, A.fingers.r, pose.rh.clone().addScaledVector(pose.rPalm, 0.05).addScaledVector(pose.rDir, 0.06), k);
        if (A.lhand) curlFingers(A.lhand, A.fingers.l, pose.lh.clone().addScaledVector(pose.lPalm, 0.05).addScaledVector(pose.lDir, 0.06), k);
      }
      ars.place(pose.center, yaw, pitch);
    } else ars.place(new THREE.Vector3(), 0, 0);
    const before = ars.shots;
    // hip fire still goes where the crosshair is, but wider; aimed fire is tight
    ars.update(dt, armed && fireHeld && this.aimK > 0.6, armed && (fireTap || (this.aimK > 0.6 && inp.tapped('mouse0'))), inp.aimHeld, this.camRay);
    if (ars.shots > before && ars.current) {
      // recoil: kick the view up, most of it comes back down by itself
      const k = { pistol: 0.022, ak: 0.011, sniper: 0.06, rpg: 0.05, grenade: 0 }[ars.current] * (inp.aimHeld ? 0.7 : 1);
      this.camPitch -= k; this.kickAcc += k * 0.75; this.camYaw += (Math.random() - 0.5) * k * 0.5;
      this.effects.shake = Math.max(this.effects.shake, ars.current === 'rpg' ? 0.45 : ars.current === 'sniper' ? 0.22 : 0.06);
      this.ui.xhair.classList.add('fire'); this.xhairT = 0.12;
    }
    if (this.kickAcc > 0) { const r = this.kickAcc * Math.min(1, dt * 7); this.camPitch += r; this.kickAcc -= r; }
    this.xhairT -= dt; if (this.xhairT <= 0) this.ui.xhair.classList.remove('fire');
    ars.updateVehicles(dt);
    if (this.downT < 0 && this.t - this.lastHurtT > 5 && this.playerHp < 100) this.playerHp = Math.min(100, this.playerHp + dt * 6);
    // the player's own vehicle blew up
    if (pl.vehicle?.wrecked) { const v = pl.vehicle; v.setDriver(null); pl.vehicle = null; pl.x = v.x + 3; pl.z = v.z + 3; }
    this.effects.setViewport(this.renderer.domElement.height, this.camera.fov);
    this.effects.update(dt);
    // HUD
    const scoped = armed && ars.current === 'sniper' && inp.aimHeld && this.camera.fov < 20;
    pl.human.group.visible = !pl.vehicle && !scoped;
    ars.gun.visible = armed && !scoped;
    this.ui.xhair.classList.toggle('show', armed && this.aiming && !scoped);
    this.ui.xhair.classList.toggle('enemy', armed && this.aimK > 0.5 && this.targetUnderCrosshair());
    this.ui.scope.classList.toggle('show', scoped);
    this.updateHud();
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

  private onShot(x: number, z: number) {
    let witnesses = 0;
    for (const p of this.peds) {
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < 55) { p.panic(x, z); witnesses++; }
    }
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
      if (v.driver === 'ai' && v.ai && Math.random() < 0.55) { v.panicT = 12; v.hornUntil = this.t + 1.2; }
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
    v.hornUntil = this.t + 3 + Math.random() * 6;   // slumped on the horn
    v.ai = null; v.rageT = 0; v.panicT = 0;
    if (cop) this.police.chasers = this.police.chasers.filter((c) => c !== v);
    v.setDriver(null);
    this.onKill(cop ? 'cop' : 'ped', v.x, v.z);
  }

  private onKill(kind: 'ped' | 'cop' | 'vehicle', x: number, z: number) {
    for (const p of this.peds) if (Math.hypot(p.x - x, p.z - z) < 70) p.panic(x, z);
    this.police.chasers = this.police.chasers.filter((c) => !c.wrecked);
    this.crimeCooldown = 0;
    if (kind === 'ped') this.crime(2, 'Murder');
    else if (kind === 'cop') this.crime(3, 'Attacked the police');
    else this.crime(1, 'Vehicle destroyed');
  }

  private hurtPlayer(dmg: number, fromX: number, fromZ: number) {
    if (this.downT >= 0) return;
    this.playerHp -= dmg * (this.player.vehicle ? 0.35 : 0.5);   // tough hero: takes a lot before going down
    this.lastHurtT = this.t;
    const pl = this.player;
    this.ui.hurt?.classList.remove('flash'); void this.ui.hurt?.offsetWidth; this.ui.hurt?.classList.add('flash');
    this.effects.blood(pl.x, pl.y + 1.2, pl.z, pl.x - fromX, pl.z - fromZ, 0.6);
    if (this.playerHp <= 0) {
      if (pl.vehicle) { pl.vehicle.setDriver(null); pl.vehicle = null; }
      this.arsenal.select(null);
      this.downT = 0;
      this.banner('YOU ARE DOWN', 3.4);
    }
  }

  crime(stars: number, why: string) {
    if (this.crimeCooldown > 0) return;
    this.crimeCooldown = 2;
    const before = this.police.stars;
    this.police.addStar(stars);
    if (this.police.stars > before) { this.banner(why.toUpperCase(), 1.4, true); this.sound.beep(660, 0.2); }
  }

  private vehicleCollisions() {
    const pl = this.player;
    const vs = this.traffic.vehicles.filter((v) => !v.dead && Math.abs(v.x - pl.x) < 200 && Math.abs(v.z - pl.z) < 200);
    const kin = (v: Vehicle) => !!v.ai && v.driver === 'ai';
    for (let i = 0; i < vs.length; i++) for (let j = i + 1; j < vs.length; j++) {
      const a = vs[i], b = vs[j];
      if (Math.abs(a.x - b.x) > 14 || Math.abs(a.z - b.z) > 14 || Math.abs(a.y - b.y) > 2.5) continue;
      for (const ca of a.circles()) for (const cb of b.circles()) {
        const dx = cb.x - ca.x, dz = cb.z - ca.z, d = Math.hypot(dx, dz), min = ca.r + cb.r;
        if (d >= min || d < 1e-4) continue;
        const nx = dx / d, nz = dz / d, pen = min - d;
        const px = ca.x + nx * ca.r, pz = ca.z + nz * ca.r;          // contact point
        const rax = px - a.x, raz = pz - a.z, rbx = px - b.x, rbz = pz - b.z;
        const vax = a.vx - a.w * raz, vaz = a.vz + a.w * rax, vbx = b.vx - b.w * rbz, vbz = b.vz + b.w * rbx;
        const vn = (vbx - vax) * nx + (vbz - vaz) * nz;            // < 0: closing
        if (kin(a) && kin(b)) {          // two AI cars nudging: soft push, no physics
          a.ai!.pushX -= nx * pen * 0.5; a.ai!.pushZ -= nz * pen * 0.5; b.ai!.pushX += nx * pen * 0.5; b.ai!.pushZ += nz * pen * 0.5;
          a.speed *= 0.6; b.speed *= 0.6;
          continue;
        }
        // a hard hit knocks an AI car out of traffic: it becomes a free rigid body
        for (const v of [a, b]) if (kin(v) && -vn > 3.5) { v.hornUntil = this.t + 1.5; this.driverReacts(v, (v === a ? b : a).driver === 'player'); }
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
        for (const v of [a, b]) v.speed = v.vx * v.dirX + v.vz * v.dirZ;
        // very hard hits lift the lighter car and can roll it over
        if (-vn > 13) { const lt = ia >= ib ? a : b; if (!kin(lt)) lt.launch(0, 1.2 + (-vn - 13) * 0.16, 0, (-vn - 13) * 0.22); }
        const mine = a.driver === 'player' ? a : b.driver === 'player' ? b : null;
        if (-vn > 2.5) {
          this.crashFx(mine ?? a, -vn, px, pz);
          const other = mine === a ? b : a;
          if (mine && other.type === 'police' && -vn > 5) this.crime(1, 'Rammed a police car');
          if (mine && -vn > 7) this.arsenal?.damageVehicle(other, (-vn - 7) * 8);
          if (-vn > 5) other.dent(px, other.y + 0.6, pz, (-vn - 5) * 0.012);
        }
      }
    }
  }

  get pedTarget() { return this.mobile ? 22 : this.lowGpu ? 34 : 45; }

  private updatePeds(dt: number) {
    const pl = this.player, v = pl.vehicle;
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
      p.human.group.visible = Math.hypot(p.x - cam.x, p.z - cam.z) < (this.lowGpu ? 70 : 100);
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
      p.update(dt, this.world);
      const d = Math.hypot(p.x - pl.x, p.z - pl.z);
      if (p.down === 0) {
        // gun pointed at them
        const ars = this.arsenal;
        if (this.aiming && ars?.current && ars.current !== 'grenade' && d < 35 && p.reactCool <= 0) {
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
          if (ahead > 0 && side < 3.5) p.flee(v.x, v.z, v.dirX, v.dirZ);
        }
        if (p.human.group.visible) this.posePed(p);
      }
      if (p.armed) this.updateShooter(p, dt, d);
      if (d > 260) p.dead = true;
      if (p.down === 0) for (const o of this.traffic.vehicles) {   // runaway / crashed cars hit people too
        if (o === v || o.dead || o.driver === 'ai' || Math.hypot(o.vx, o.vz) < 5) continue;
        if (Math.abs(o.x - p.x) > 6 || Math.abs(o.z - p.z) > 6) continue;
        for (const c of o.circles()) if (Math.hypot(p.x - c.x, p.z - c.z) < c.r + 0.35) {
          if (p.hit(o.vx, o.vz)) { this.effects?.blood(p.x, p.y + 1, p.z, o.vx / 10, o.vz / 10, 0.8); if (p.killed) this.effects?.pool(p.x, p.z, p.y); }
          break;
        }
      }
      if (!v || p.down > 0) continue;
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
      // dodge a vehicle coming at them
      if (sp > 6 && d < 14) {
        const ahead = (p.x - v.x) * v.dirX + (p.z - v.z) * v.dirZ;
        const side = Math.abs((p.x - v.x) * -v.dirZ + (p.z - v.z) * v.dirX);
        if (ahead > 0 && side < 2.5 && Math.random() < 0.6) p.flee(v.x, v.z, v.dirX, v.dirZ);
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
        if (Math.abs(dx) > 0.62 || Math.abs(dz) > 0.62) continue;
        const d = Math.hypot(dx, dz);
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
    for (const p of this.peds) if (p.dead) { this.scene.remove(p.human.group); if (p.gun) this.scene.remove(p.gun); }
    this.peds = this.peds.filter((p) => !p.dead);
    const want = this.pedTarget;
    for (let i = 0; i < 2 && this.peds.length < want; i++) this.addPed(70, 200);
  }

  private respawn() {
    const pl = this.player;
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
  private camDist = 4;
  introT = -1;
  private introFrom: THREE.Vector3 | null = null;
  private introLook: THREE.Vector3 | null = null;
  private updateCamera(dt: number) {
    const pl = this.player, v = pl.vehicle;
    const damp = (rate: number) => 1 - Math.exp(-rate * dt);
    const armed = !v && this.aiming && this.downT < 0;
    const zoom = armed && this.input.aimHeld;
    const mult = [1, 1.45, 0.7][this.camMode];
    let dist: number, pivotH: number, shoulder = 0, restPitch: number;
    if (v) {
      const sp = Math.hypot(v.vx, v.vz);
      dist = v.spec.camDist * 0.82 * mult * (1 + Math.min(0.3, sp * 0.009));
      pivotH = v.spec.camHeight * 0.52;
      restPitch = 0.17;
      if (this.camIdle > 0.45) {
        // follow the direction the car is actually moving (shows the drift), or its nose when slow
        const fwd = v.vx * v.dirX + v.vz * v.dirZ;
        const velYaw = Math.atan2(v.vz, v.vx);
        let want = v.h;
        if (sp > 4 && fwd > 0) want = v.h + angleDiff(v.h, velYaw) * 0.65;
        const rate = sp < 1 ? 1.2 : 3.5 + Math.min(4, sp * 0.15);
        this.camYaw += angleDiff(this.camYaw, want) * damp(rate);
        this.camPitch += (restPitch - this.camPitch) * damp(2.5);
      }
    } else if (armed) {
      dist = zoom ? 2.05 : 2.4; pivotH = 1.62; shoulder = 0.72; restPitch = 0.05;
    } else {
      dist = 3.3 * mult; pivotH = 1.55; shoulder = 0.3; restPitch = 0.13;
      if (this.camIdle > 0.7 && pl.speed > 1.5) {   // swing in behind the player while they run
        this.camYaw += angleDiff(this.camYaw, pl.h) * damp(pl.speed > 5 ? 2.6 : 1.6);
        this.camPitch += (restPitch - this.camPitch) * damp(1.5);
      }
    }
    const cy0 = Math.cos(this.camYaw), sy0 = Math.sin(this.camYaw);
    const rx = -sy0, rz = cy0;   // camera right
    // pivot (what the camera orbits): springs, stiffer sideways so the player never drifts out of frame
    const look = v ? clamp(v.speed * 0.06, -1, 2) : 0;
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
    for (let d = 0.6; d <= dist; d += 0.45) {
      const x = this.camPivot.x + bx * d, y = this.camPivot.y + by * d, z = this.camPivot.z + bz * d;
      if (y < 40 && this.world.wallAt(x, z)) { free = Math.max(0.7, d - 0.4); break; }
    }
    this.camDist += (free - this.camDist) * (free < this.camDist ? damp(25) : damp(2.5));
    if (!this.camInit) this.camDist = free;
    const cam = this.camera.position;
    cam.set(this.camPivot.x + bx * this.camDist, this.camPivot.y + by * this.camDist, this.camPivot.z + bz * this.camDist);
    const ground = this.world.heightAt(cam.x, cam.z, pl.y) + 0.35;
    if (cam.y < ground) cam.y = ground;
    this.camInit = true;
    this.camTarget.copy(this.camPivot);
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
    if (armed) this.camera.rotateX(0.05);
    // shake: crashes, blasts, and a light rumble at high speed
    const spd = v ? Math.hypot(v.vx, v.vz) : 0;
    const sh = (this.effects?.shake ?? 0) * 0.14 + Math.max(0, spd - 30) * 0.0006;
    if (sh > 0) {
      this.camera.position.x += (Math.random() - 0.5) * sh; this.camera.position.y += (Math.random() - 0.5) * sh;
      this.camera.rotateZ((Math.random() - 0.5) * sh * 0.15);
    }
    const d = this.arsenal?.def;
    const fov = zoom && d ? d.zoomFov : armed ? 55 : v ? 60 + Math.min(9, Math.max(0, spd - 12) * 0.18) : 58;
    if (Math.abs(this.camera.fov - fov) > 0.05) { this.camera.fov += (fov - this.camera.fov) * damp(zoom ? 12 : 3); this.camera.updateProjectionMatrix(); }
    // shadow box follows the player, snapped to shadow-map texels so shadows don't shimmer
    const texel = 160 / 2048;
    const sx = Math.round(pl.x / texel) * texel, sz = Math.round(pl.z / texel) * texel;
    this.sun.position.set(sx + 140, 160, sz + 80);
    this.sun.target.position.set(sx, 0, sz);
  }

  private updateAudio() {
    const v = this.player.vehicle;
    const eng = v ? Math.abs(v.speed) / v.spec.maxSpeed : -1;
    const cop = this.police.stars > 0 ? this.police.chasers.reduce((m, c) => Math.min(m, Math.hypot(c.x - this.player.x, c.z - this.player.z)), Infinity) : Infinity;
    const siren = cop < 300 ? 1 - cop / 300 : 0;
    let horn = !!v && this.input.horn;
    if (!horn) for (const o of this.traffic.vehicles) if (o.hornUntil > this.t && Math.hypot(o.x - this.player.x, o.z - this.player.z) < 40) { horn = true; break; }
    this.sound.update(this.t, eng, v ? v.type : '', siren, horn);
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

  banner(text: string, secs: number, small = false, sub = '') {
    const el = $('banner');
    if (!el) return;
    el.textContent = text;
    if (sub) { const s2 = document.createElement('small'); s2.textContent = sub; el.appendChild(s2); }
    el.style.fontSize = small ? '28px' : '';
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
    if (Math.floor(this.t * 2) !== Math.floor((this.t - dt) * 2)) {
      const gpuShort = this.gpu.replace(/^ANGLE \(|\)$/g, '').split(',').slice(0, 2).join(',').slice(0, 48);
      this.fpsEl.textContent = `FPS ${Math.round(this.fps)} · ${gpuShort}${this.softwareGpu ? ' · HARDWARE ACCELERATION OFF' : ''}`;
      this.fpsEl.style.color = this.softwareGpu || this.fps < 25 ? '#ff7070' : '#fff';
    }
    this.hudT -= dt;
    if (this.bannerUntil && this.t > this.bannerUntil) { $('banner')?.classList.remove('show'); this.bannerUntil = 0; }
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
    // dynamic resolution: keep the frame rate smooth on weaker GPUs
    if (dt > 0) {
      const w = this.fpsWin; w.t += dt; w.frames++;
      if (w.t > 2) {
        const f = w.frames / w.t; w.t = 0; w.frames = 0;
        let pr = this.pixelRatio;
        if (f < 50 && pr > 0.6) pr = Math.max(0.6, pr - 0.15);
        else if (f > 57 && pr < this.maxPixelRatio) pr = Math.min(this.maxPixelRatio, pr + 0.1);
        if (pr !== this.pixelRatio) { this.pixelRatio = pr; this.renderer.setPixelRatio(pr); this.resize(); }
      }
    }
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.resize);
    this.input.dispose();
    this.sound.ctx?.close();
    this.renderer.dispose();
  }
}
