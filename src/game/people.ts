import * as THREE from 'three';
import { cumulative, pick, sampleAt, P2 } from './util';
import type { World, RoadData } from './world';
import { humanModel, RealHuman, Dress, dressHuman, makeHat, headBone } from './models';

const mats = new Map<number, THREE.MeshStandardMaterial>();
const mat = (c: number) => {
  let m = mats.get(c);
  if (!m) mats.set(c, (m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.85 })));
  return m;
};
const G = {
  leg: new THREE.BoxGeometry(0.17, 0.85, 0.17).translate(0, -0.425, 0),
  arm: new THREE.BoxGeometry(0.13, 0.62, 0.13).translate(0, -0.31, 0),
  torso: new THREE.BoxGeometry(0.28, 0.62, 0.44),
  kurta: new THREE.BoxGeometry(0.3, 0.5, 0.46),
  skirt: new THREE.CylinderGeometry(0.2, 0.32, 0.9, 7),
  head: new THREE.SphereGeometry(0.14, 8, 6),
  hair: new THREE.BoxGeometry(0.26, 0.1, 0.27),
  bun: new THREE.SphereGeometry(0.08, 6, 4),
  turban: new THREE.SphereGeometry(0.16, 8, 5, 0, Math.PI * 2, 0, Math.PI / 2),
};
const SKIN = [0x8d5a3b, 0xa56b45, 0x7a4b2f, 0xc08860, 0x6b4128];
const SHIRT = [0xe9e3d3, 0x3b5f8f, 0x8f3b3b, 0xd9c27a, 0x5a7a4a, 0xffffff, 0x2a2a2a, 0x7d5ba6, 0xd98b3a];
const PANTS = [0x2a2f3a, 0x3d3b36, 0x6b5f4a, 0x1f2430, 0xbfb6a0];
const SARI = [0xd6336c, 0xe8a317, 0x1f9e89, 0xc0392b, 0x8e44ad, 0x2e86c1, 0xf39c12];
const TURBAN = [0xff9933, 0x1f3f8a, 0xc0392b, 0xf2c418];

export type Look = 'man' | 'kurta' | 'sari' | 'player';

/** Who a person is: a name, a job, and how that changes the way they walk, stop, react and fight. */
export type RoleId = 'office' | 'student' | 'vendor' | 'tourist' | 'labourer' | 'jogger' | 'elder' | 'business' | 'goon';
interface RoleDef { label: string; w: number; speed: [number, number]; pause: number; brave: number; armed: number; hp: number }
export const ROLES: Record<RoleId, RoleDef> = {
  office: { label: 'Office worker', w: 18, speed: [1.4, 1.75], pause: 0.5, brave: 0.12, armed: 0, hp: 100 },
  student: { label: 'College student', w: 14, speed: [1.2, 1.5], pause: 1.6, brave: 0.25, armed: 0, hp: 100 },
  vendor: { label: 'Street vendor', w: 8, speed: [0.8, 1.0], pause: 4, brave: 0.3, armed: 0, hp: 110 },
  tourist: { label: 'Tourist', w: 10, speed: [0.85, 1.1], pause: 2.2, brave: 0.02, armed: 0, hp: 90 },
  labourer: { label: 'Labourer', w: 12, speed: [1.1, 1.3], pause: 1, brave: 0.45, armed: 0, hp: 130 },
  jogger: { label: 'Jogger', w: 6, speed: [2.9, 3.4], pause: 0.15, brave: 0.2, armed: 0, hp: 110 },
  elder: { label: 'Retired uncle-ji', w: 8, speed: [0.65, 0.85], pause: 2, brave: 0.05, armed: 0, hp: 70 },
  business: { label: 'Rich businessman', w: 5, speed: [1.2, 1.4], pause: 0.8, brave: 1, armed: 0.7, hp: 140 },
  goon: { label: 'Local goon', w: 4, speed: [1.0, 1.25], pause: 2.5, brave: 1, armed: 0.85, hp: 150 },
};
const MALE_NAMES = ['Aarav', 'Rohan', 'Kabir', 'Ishaan', 'Vikram', 'Arjun', 'Rahul', 'Sameer', 'Aditya', 'Karan', 'Manish', 'Deepak', 'Harpreet', 'Gurpreet', 'Imran', 'Faizan', 'Raj', 'Sunil', 'Ramesh', 'Mohan', 'Tenzin', 'Joseph', 'Vivek', 'Amit', 'Sanjay', 'Abdul'];
const FEMALE_NAMES = ['Ananya', 'Priya', 'Neha', 'Pooja', 'Simran', 'Kavya', 'Meera', 'Riya', 'Sana', 'Ayesha', 'Divya', 'Nisha', 'Lakshmi', 'Sunita', 'Jaspreet', 'Fatima', 'Anjali', 'Rekha'];
/** person models that are women (RenderPeople scans); everything else is a man */
const FEMALE_MODELS = new Set(['rp_carla', 'rp_claudia', 'rp_sophia']);
function pickRole(): RoleId {
  const all = Object.entries(ROLES) as [RoleId, RoleDef][];
  let r = Math.random() * all.reduce((a, [, d]) => a + d.w, 0);
  for (const [k, d] of all) { r -= d.w; if (r <= 0) return k; }
  return 'office';
}

export class Human {
  group = new THREE.Group();
  legL: THREE.Mesh; legR: THREE.Mesh; armL: THREE.Mesh; armR: THREE.Mesh; body = new THREE.Group();
  phase = Math.random() * 10;
  real: RealHuman | null = null;
  /** camera spot (set by the game each frame): people far from it animate at a lower rate */
  static cam = { x: 0, z: 0 };
  private animAcc = 0; private animTick = 0; private poseNo = 0; private animAt = 0;

  constructor(look: Look = pick(['man', 'man', 'kurta', 'sari'] as Look[])) {
    this.real = humanModel(look === 'player');
    if (look === 'player') { this.stride = 1; this.posture = 0; this.idleRate = 1; }   // tuned to the player's speeds
    if (this.real) {
      // realistic rigged model; the box limbs below are unused placeholders
      this.legL = this.legR = this.armL = this.armR = new THREE.Mesh();
      this.body.add(this.real.root);
      this.group.add(this.body);
      // a skeleton is sent to the graphics chip every frame it is drawn; only do it after the pose really changed
      const seen = new Set<THREE.Skeleton>();
      this.real.root.traverse((o) => {
        const sk = (o as THREE.SkinnedMesh).skeleton;
        if (!sk || seen.has(sk)) return;
        seen.add(sk);
        const orig = sk.update.bind(sk);
        let last = -1;
        // people not run by the walk cycle (lying down, thrown, seated): always
        sk.update = () => { if (last !== this.poseNo || performance.now() - this.animAt > 120 || this.group.parent?.type !== 'Scene') { last = this.poseNo; orig(); } };
      });
      return;
    }
    const skin = mat(pick(SKIN));
    let shirt = mat(pick(SHIRT)), pants = mat(pick(PANTS));
    if (look === 'player') { shirt = mat(0xff8a1c); pants = mat(0x23324a); }
    if (look === 'kurta') { const c = pick([0xf2efe6, 0xe9e0c8, 0x9fc5e8, 0xf6d6a8]); shirt = mat(c); pants = mat(0xf2efe6); }
    const sari = look === 'sari' ? mat(pick(SARI)) : null;

    this.legL = new THREE.Mesh(G.leg, sari ? skin : pants);
    this.legR = new THREE.Mesh(G.leg, sari ? skin : pants);
    this.legL.position.set(0, 0.88, 0.1);
    this.legR.position.set(0, 0.88, -0.1);
    this.armL = new THREE.Mesh(G.arm, look === 'sari' ? skin : shirt);
    this.armR = new THREE.Mesh(G.arm, look === 'sari' ? skin : shirt);
    this.armL.position.set(0, 1.47, 0.29);
    this.armR.position.set(0, 1.47, -0.29);
    const torso = new THREE.Mesh(G.torso, sari ?? shirt);
    torso.position.y = 1.2;
    const head = new THREE.Mesh(G.head, skin);
    head.position.y = 1.66;
    this.body.add(torso, head, this.legL, this.legR, this.armL, this.armR);
    if (look === 'kurta') { const k = new THREE.Mesh(G.kurta, shirt); k.position.y = 0.72; this.body.add(k); }
    if (sari) {
      const sk = new THREE.Mesh(G.skirt, sari); sk.position.y = 0.45; this.body.add(sk);
      const bun = new THREE.Mesh(G.bun, mat(0x141210)); bun.position.set(-0.13, 1.7, 0); this.body.add(bun);
    }
    if (look === 'kurta' && Math.random() < 0.35) {
      const t = new THREE.Mesh(G.turban, mat(pick(TURBAN))); t.position.y = 1.7; this.body.add(t);
    } else {
      const hair = new THREE.Mesh(G.hair, mat(0x141210)); hair.position.y = 1.78; this.body.add(hair);
    }
    this.body.traverse((o) => { if ((o as THREE.Mesh).isMesh) o.castShadow = true; });
    this.group.add(this.body);
  }

  /** uniform (police khaki, delivery tee) and the cap / helmet that goes with it */
  dress: Dress | null = null;
  private hat: THREE.Group | null = null; private head: THREE.Object3D | null = null;
  setDress(d: Dress) {
    this.dress = d;
    if (!this.real) return;
    dressHuman(this.real.root, d);
    this.hat = makeHat(d); this.head = headBone(this.real.root);
    this.group.add(this.hat);
  }
  private static hv = new THREE.Vector3();
  /** keep the cap on the head (call after the pose is set) */
  placeHat() {
    if (!this.hat || !this.head) return;
    this.group.updateMatrixWorld(true);
    const v = this.head.getWorldPosition(Human.hv);
    this.group.worldToLocal(v);
    this.hat.position.set(v.x + 0.02, v.y + 0.17, v.z);
  }

  /** Walk cycle; speed in m/s. */
  animate(dt: number, speed: number) {
    if (this.real) {
      const r = this.real;
      if (!r.mixer || !this.group.visible) return;
      // far people: pose every 2nd / 4th frame (looks the same from there, a lot less work)
      const d = Math.hypot(this.group.position.x - Human.cam.x, this.group.position.z - Human.cam.z);
      const every = d < 28 ? 1 : d < 55 ? 2 : 4;
      this.animAt = performance.now();
      this.animAcc += dt;
      if (++this.animTick < every) return;
      this.animTick = 0; dt = this.animAcc; this.animAcc = 0;
      this.poseNo++;
      if (this.dying) { r.mixer.update(dt); return; }
      // idle <-> walk <-> run blended by ground speed. Each cycle plays at exactly the rate this person's own
      // stride needs for that speed (feet planted, no sliding): a slow shuffle is a slow cycle, not a fast one
      // that skates. Everyone has their own stride, so a crowd never steps in time.
      const sw = r.walkSpeed * this.stride, sr = r.runSpeed * this.stride;
      const m0 = Math.min(1, speed / 0.7), move = m0 * m0 * (3 - 2 * m0);
      // walk up to ~2 m/s, all jog/run from ~2.8 (no fast-forwarded walk cycle mixed into a jog: that looked robotic)
      const runW = r.run ? Math.min(1, Math.max(0, (speed - 1.9) / 0.9)) : 0;
      const walkW = move * (1 - runW);
      if (r.walk) { r.walk.setEffectiveWeight(walkW); r.walk.timeScale = Math.max(0.3, Math.min(r.run ? 1.6 : 2.4, speed / sw)); }
      // faster running = longer strides as well as quicker steps, so the cycle speeds up less than the body
      if (r.run) { r.run.setEffectiveWeight(runW); r.run.timeScale = Math.max(0.72, Math.min(1.35, Math.pow(Math.max(speed, 0.1) / sr, 0.75))); }
      if (r.idle) { r.idle.setEffectiveWeight(1 - move); r.idle.timeScale = this.idleRate; }
      else if (r.walk && move < 0.05) { r.walk.setEffectiveWeight(1); r.walk.timeScale = 0; }
      // bank into turns; own posture (upright / stooped), leaning forward into a run, a jolt back when hit
      this.body.rotation.x = this.lean;
      this.body.rotation.z = -(this.posture + runW * 0.09) + this.flinch;
      r.mixer.update(dt);
      return;
    }
    this.phase += dt * (2 + speed * 2.6);
    const a = Math.min(0.9, speed * 0.25) * Math.sin(this.phase);
    this.legL.rotation.z = a; this.legR.rotation.z = -a;
    this.armL.rotation.z = -a * 0.8; this.armR.rotation.z = a * 0.8;
    this.body.position.y = Math.abs(Math.sin(this.phase)) * Math.min(0.06, speed * 0.015);
  }
  dying = false;
  lean = 0;
  /** this person's stride (x walk/run cycle length), idle sway rate, forward stoop (rad) and hit jolt (rad) */
  stride = 0.88 + Math.random() * 0.24; idleRate = 0.8 + Math.random() * 0.4; posture = (Math.random() - 0.4) * 0.07; flinch = 0;
  private fallAxis = new THREE.Vector3(0, 0, -1);
  /** Play the death animation (shot). Returns false if this model has none. */
  die(): boolean {
    const r = this.real;
    if (!r?.death) return false;
    this.dying = true;
    for (const a of [r.walk, r.idle, r.run]) a?.setEffectiveWeight(0);
    r.death.reset().setEffectiveWeight(1).play();
    return true;
  }
  /** Knocked over: tip about the feet towards local direction (lx, lz) with a small bounce. */
  setFall(lx: number, lz: number) {
    const l = Math.hypot(lx, lz) || 1;
    this.fallAxis.set(lz / l, 0, -lx / l);
  }
  lieDown(t: number) {
    const k = Math.min(1, t * 2.6);
    const ang = (Math.PI / 2) * (k * k * (3 - 2 * k)) + (k >= 1 ? Math.sin(Math.min(1, (t - 0.38) * 4) * Math.PI) * 0.06 * Math.exp(-(t - 0.38) * 4) : 0);
    this.body.quaternion.setFromAxisAngle(this.fallAxis, ang);
    this.body.position.y = 0.12 * k;
  }
  /** Rotate the body by `ang` about the fall axis (around its middle while airborne). */
  tumbleTo(ang: number) {
    this.body.quaternion.setFromAxisAngle(this.fallAxis, ang);
    const lying = Math.abs(Math.sin(ang));
    this.body.position.y = 0.12 * lying;
  }
  standUp() {
    this.body.quaternion.identity(); this.body.position.y = 0; this.dying = false;
    const r = this.real; if (r?.death) r.death.stop();
  }
}

/* ---- walkable roads by 40 m cell: nearest footpath and junction look-ups stay cheap ---- */
const CELL = 40;
const ROAD_GRID = new WeakMap<object, Map<string, RoadData[]>>();
function roadGrid(world: World): Map<string, RoadData[]> {
  let g = ROAD_GRID.get(world.map);
  if (g) return g;
  g = new Map();
  for (const r of world.map.roads) {
    if (r.b || r.w < 3) continue;
    const seen = new Set<string>();
    for (let i = 0; i < r.p.length; i++) {
      const a = r.p[i], b = r.p[i + 1] ?? a, n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 15));
      for (let k = 0; k <= n; k++) {
        const key = `${Math.floor((a[0] + (b[0] - a[0]) * k / n) / CELL)},${Math.floor((a[1] + (b[1] - a[1]) * k / n) / CELL)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        let arr = g.get(key);
        if (!arr) g.set(key, (arr = []));
        arr.push(r);
      }
    }
  }
  ROAD_GRID.set(world.map, g);
  return g;
}
function roadsNear(world: World, x: number, z: number): RoadData[] {
  const g = roadGrid(world), cx = Math.floor(x / CELL), cz = Math.floor(z / CELL), out = new Set<RoadData>();
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const r of g.get(`${cx + i},${cz + j}`) ?? []) out.add(r);
  return [...out];
}
/** Closest point on a walkable road: the road, distance along it, and how far away it is. */
function nearestPath(world: World, x: number, z: number, wide = false): { road: RoadData; s: number; d: number } | null {
  let best = Infinity, br: RoadData | null = null, bs = 0;
  for (const r of wide ? world.map.roads : roadsNear(world, x, z)) {
    if (r.b || r.w < 3) continue;
    let acc = 0;
    for (let i = 1; i < r.p.length; i++) {
      const a = r.p[i - 1], b = r.p[i], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1;
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (L * L)));
      const d = Math.hypot(a[0] + dx * t - x, a[1] + dz * t - z);
      if (d < best) { best = d; br = r; bs = acc + t * L; }
      acc += L;
    }
  }
  if (!br && !wide) return nearestPath(world, x, z, true);
  return br ? { road: br, s: bs, d: best } : null;
}

/** Ambient pedestrian walking along a footpath beside a road. */
export interface Task {
  kind: 'stand' | 'walk' | 'board';
  x: number; z: number; h?: number;
  /** seconds left (stand), walking speed (walk) */
  t?: number; speed?: number;
  /** board: the car and the door; phase 0 walk, 1 door opening, 2 stepping in */
  v?: unknown; door?: string; phase?: number;
  /** called when done; may give the next task */
  then?: () => void;
}

export class Ped {
  human = new Human();
  x = 0; z = 0; y = 0; h = 0;
  road!: RoadData; cum!: number[]; s = 0; dir = 1; side = 1; speed = 1.3;
  /** natural walking: real (eased) speed, occasional stops to look around / chat, turning on the spot */
  curSpd = 0; pauseT = 0; nextPause = 6 + Math.random() * 25; turnErr = 0; blockT = 0;
  chatWith: { x: number; z: number } | null = null;
  down = 0; vx = 0; vz = 0; vy = 0; fleeT = 0; fleeX = 0; fleeZ = 0;
  dead = false;
  hp = 100;
  killed = false;
  /** hands up while a gun is pointed at them (s); angry: goes for the player (s); who: the target */
  surrenderT = 0; angryT = 0; reactCool = 0; hitCool = 0;
  /** armed: carries a gun and shoots when hostile (rich / strong NPCs, police). keepDist: how close they come. */
  armed = false; cop = false; keepDist = 1.15; shootCool = 1;
  /** game time of this person's last shot (radar blip flashes) */
  firedAt = -9;
  gun: THREE.Object3D | null = null;
  copCar: object | null = null;
  brave = Math.random() < 0.22;
  target: { x: number; z: number } | null = null;
  role: RoleId = 'office';
  name = '';
  /** running off along the footpath, away from danger (s) */
  runT = 0; private dangerX = 0; private dangerZ = 0;
  /** off the footpath (fled, fought, held up): find the nearest one again once calm */
  away = false;
  /** walking round an obstacle (s) / side-stepping in a gunfight (s) / closing in to get a clear shot (s) */
  detourT = 0; private detourSign = 1; strafeT = 0; private strafeSign = 1; private strafeOn = false; pushIn = 0;
  /** a job being done right now (standing guard, walking to a car, checking papers) — run by the Duties manager */
  task: Task | null = null;
  /** posted somewhere (a police picket): goes back there when the trouble is over */
  post: { x: number; z: number; h: number } | null = null;
  /** shown under the name tag instead of the role (e.g. 'Zomato delivery partner') */
  job = '';
  /** own running pace (m/s): an uncle-ji can't sprint like a jogger */
  runSp = 3.9 + Math.random() * 1.1;
  /** heard gunfire: reacts after a short, personal delay (s), in its own way */
  reactIn = 0; private reactKind: 'flee' | 'cover' | 'freeze' = 'flee'; reactX = 0; reactZ = 0;
  /** hiding from a shooter behind something solid: the spot, seconds left, crouched there with hands over the head */
  coverT = 0; coverX = 0; coverZ = 0; cowering = false;
  /** a small side-step to pass someone on the footpath (world offset, fades) */
  nudgeX = 0; nudgeZ = 0;
  /** Police on foot. copState: getting out / behind the car / moving up / walking up to arrest / searching / going back.
      seeT: how long they have had you in sight; lostT: since they last saw you; lastX/Z: where that was (all they know);
      aimT: reaction before the first shot; burst: shots left in this burst; recoil: gun kick (0-1). */
  copState: '' | 'exit' | 'cover' | 'engage' | 'approach' | 'search' | 'return' = '';
  seeT = 0; lostT = 0; lastX = 0; lastZ = 0; aimT = 1; burst = 0; recoil = 0; searchT = 0; copDriver = false;
  get roleLabel() { return this.job || (this.cop ? 'Delhi Police officer' : ROLES[this.role].label); }
  get maxHp() { return this.cop ? 150 : ROLES[this.role].hp; }
  /** Give this person a name and a job (sets speed, habits, courage, weapon, health). */
  assignRole(role: RoleId = pickRole()) {
    const d = ROLES[role];
    this.role = role;
    // a name that fits the person you see (no 'Pooja' on a man)
    const list = FEMALE_MODELS.has(this.human.real?.name ?? '') ? FEMALE_NAMES : MALE_NAMES;
    this.name = list[Math.floor(Math.random() * list.length)];
    this.speed = d.speed[0] + Math.random() * (d.speed[1] - d.speed[0]);
    this.brave = Math.random() < d.brave;
    this.armed = Math.random() < d.armed;
    this.hp = d.hp;
    this.keepDist = this.armed ? 9 + Math.random() * 4 : 1.15;
    this.nextPause = (6 + Math.random() * 25) / d.pause;
    const run: Partial<Record<RoleId, [number, number]>> = { elder: [2.3, 2.9], jogger: [5.0, 5.6], tourist: [3.3, 4.1], business: [3.5, 4.3], labourer: [4.4, 5.2], vendor: [3.6, 4.4] };
    const rr = run[role] ?? [3.9, 5.0];
    this.runSp = rr[0] + Math.random() * (rr[1] - rr[0]);
    if (role === 'elder') this.human.posture = 0.08 + Math.random() * 0.06;   // a little stooped
    else if (role === 'jogger' || role === 'business') this.human.posture = -0.02 + Math.random() * 0.03;   // upright
  }

  /** Heard gunfire from (x, z), d metres away (seen: had a clear view of it). The body reacts first (stop, turn
      to the noise), then each person does their own thing: runs, ducks behind something solid, or stands
      frozen a moment longer before running. Nearer = quicker and more likely to dive for cover. */
  hearShot(x: number, z: number, d: number, seen: boolean) {
    if (this.down > 0 || this.angryT > 0 || this.cop) return;
    if (this.coverT > 0) { this.coverT = Math.max(this.coverT, 2.5 + Math.random() * 2); return; }   // stays down
    if (this.fleeT > 0 || this.runT > 0 || this.reactIn > 0) return;
    this.reactX = x; this.reactZ = z;
    const r = Math.random();
    if (this.armed && d < 30) this.reactKind = 'flee';   // panic() turns an armed one round to fight
    else if (d < 9) this.reactKind = r < 0.6 ? 'flee' : r < 0.85 ? 'cover' : 'freeze';
    else if (d < 28) this.reactKind = r < 0.42 ? 'cover' : r < 0.82 ? 'flee' : 'freeze';
    else this.reactKind = r < 0.45 ? 'freeze' : r < 0.8 ? 'flee' : 'cover';
    // startle (~0.2 s) + working out what and where it was (longer far away, or when they didn't see it)
    this.reactIn = 0.12 + Math.random() * 0.25 + d * 0.01 + (seen ? 0 : 0.3)
      + (this.reactKind === 'freeze' ? 0.8 + Math.random() * 1.8 : 0);
    // stop and look towards the noise at once
    this.watchX = x; this.watchZ = z; this.watchT = Math.max(this.watchT, this.reactIn);
    this.pauseT = Math.max(this.pauseT, this.reactIn); this.chatWith = null;
  }
  /** cars standing still right now (set by the game each frame): they make good cover too */
  static parked: { x: number; z: number; r: number }[] = [];
  /** Something solid between them and the shooter, a few metres away: a tree, a pillar, a wall corner, a parked car. */
  findCover(world: World, sx: number, sz: number): boolean {
    const near = Ped.parked.filter((c) => Math.abs(c.x - this.x) < 14 && Math.abs(c.z - this.z) < 14);
    const c = world.coverSpot(this.x, this.z, sx, sz, 11, near);
    if (!c) return false;
    this.coverX = c.x; this.coverZ = c.z;
    this.coverT = 4 + Math.random() * 5; this.cowering = false; this.fleeT = 0; this.runT = 0; this.chatWith = null; this.pauseT = 0;
    return true;
  }

  /** A police officer on foot moving to (gx, gz) at up to `want` m/s, facing (fx, fz) when walking or standing
      (gun on the suspect) and the way they run when running. Human turn rate, eased speed, walls in the way. */
  copStep(dt: number, world: World, gx: number, gz: number, fx: number, fz: number, want: number) {
    this.reactCool -= dt; this.hitCool -= dt;
    const dx = gx - this.x, dz = gz - this.z, l = Math.hypot(dx, dz);
    const sp = l > 0.35 ? Math.min(want, l * 2.2) : 0;
    this.curSpd += (sp - this.curSpd) * Math.min(1, dt * (sp > this.curSpd ? 3.2 : 6));
    let mx = l > 1e-3 ? dx / l : 0, mz = l > 1e-3 ? dz / l : 0;
    if (this.detourT > 0) { const k = this.detourSign, ox = mx; mx = mx * 0.25 - mz * k; mz = mz * 0.25 + ox * k; const ml = Math.hypot(mx, mz) || 1; mx /= ml; mz /= ml; }
    this.x += mx * this.curSpd * dt; this.z += mz * this.curSpd * dt;
    const p = { x: this.x, z: this.z };
    if (world.resolveCircle(p, 0.3).hit && this.detourT <= 0) { this.detourSign = Math.random() < 0.5 ? 1 : -1; this.detourT = 0.8; }
    this.detourT -= dt;
    this.x = p.x; this.z = p.z;
    const th = this.curSpd > 2.6 ? Math.atan2(mz, mx) : Math.atan2(fz - this.z, fx - this.x);
    this.turnTo(th, dt, 5);
    this.human.flinch *= Math.exp(-dt * 7);
    this.human.animate(dt, this.curSpd);
    this.sync();
  }
  /** turn towards heading th at a human rate (rad/s), banking a little into the turn */
  private turnTo(th: number, dt: number, rate: number) {
    let d = th - this.h;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    this.turnErr = d;
    const step = Math.max(-rate * dt, Math.min(rate * dt, d * Math.min(1, dt * 6)));
    this.h += step;
    const bank = Math.max(-0.1, Math.min(0.1, (step / Math.max(dt, 1e-3)) * this.curSpd * 0.025));
    this.human.lean += (bank - this.human.lean) * Math.min(1, dt * 6);
  }
  /** Someone pointed a gun at them: most freeze with their hands up, a few brave ones charge. */
  aimedAt(fromX: number, fromZ: number) {
    if (this.down > 0 || this.reactCool > 0 || this.angryT > 0) return;
    this.reactCool = 6;
    if (this.armed || (this.brave && Math.random() < 0.5)) { this.angryT = 14; this.fleeT = 0; return; }
    this.surrenderT = 2.5 + Math.random() * 2.5; this.fleeT = 0; this.runT = 0;
    this.fleeX = fromX; this.fleeZ = fromZ;   // remembered, to face and then run from
  }

  spawn(world: World, px: number, pz: number, minD: number, maxD: number, rnd = Math.random, ok?: (x: number, z: number) => boolean): boolean {
    roadGrid(world);   // built once, during loading
    const roads = world.map.roads;
    for (let tries = 0; tries < 300; tries++) {
      const r = roads[Math.floor(rnd() * roads.length)];
      if (r.b || r.w < 4) continue;
      const p0 = r.p[Math.floor(rnd() * r.p.length)];
      const d = Math.hypot(p0[0] - px, p0[1] - pz);
      if (d < minD - 100 || d > maxD + 100) continue;
      const cum = cumulative(r.p);
      const s = rnd() * cum[cum.length - 1];
      const side = r.d ? (rnd() < 0.5 ? 1 : -1) : 0;
      const off = r.d ? r.w / 2 + 1.4 + rnd() * 0.8 : (rnd() - 0.5) * r.w * 0.6;
      const smp = sampleAt(r.p as P2[], cum, s);
      const x = smp.x - smp.dz * off * (side || 1), z = smp.z + smp.dx * off * (side || 1);
      const dd = Math.hypot(x - px, z - pz);
      if (dd < minD || dd > maxD) continue;
      if (world.solidAt(x, z, 0.4)) continue;
      if (ok && !ok(x, z)) continue;   // never pops up where you are looking
      this.road = r; this.cum = cum; this.s = s; this.side = side; this.dir = rnd() < 0.5 ? 1 : -1;
      this.offset = off;
      this.speed = 1.0 + rnd() * 0.7;
      this.x = x; this.z = z; this.down = 0; this.dead = false; this.hp = 100; this.killed = false; this.fleeT = 0;
      this.human.standUp();
      this.assignRole();
      return true;
    }
    return false;
  }
  offset = 2;

  /** Put this person at (x, z) (a driver climbing out, police leaving their car), walking the nearest footpath. */
  placeAt(world: World, x: number, z: number): boolean {
    const n = nearestPath(world, x, z);
    const br = n && n.d < 120 ? n.road : null, bs = n?.s ?? 0;
    if (!br) return false;
    this.road = br; this.cum = cumulative(br.p); this.s = bs;
    this.side = br.d ? (Math.random() < 0.5 ? 1 : -1) : 0;
    this.offset = br.d ? br.w / 2 + 1.6 : 0;
    this.dir = Math.random() < 0.5 ? 1 : -1;
    this.x = x; this.z = z; this.down = 0; this.dead = false; this.killed = false; this.fleeT = 0;
    this.human.standUp();
    this.assignRole();
    return true;
  }

  /** Back onto the nearest footpath, on the side of the road we are standing on. */
  rejoin(world: World) {
    const n = nearestPath(world, this.x, this.z);
    if (!n) return;
    const r = n.road;
    this.road = r; this.cum = cumulative(r.p as P2[]); this.s = n.s;
    const smp = sampleAt(r.p as P2[], this.cum, n.s);
    const cross = (this.x - smp.x) * -smp.dz + (this.z - smp.z) * smp.dx;
    this.side = r.d ? (cross >= 0 ? 1 : -1) : 0;
    this.offset = r.d ? r.w / 2 + 1.4 + Math.random() * 0.8 : Math.max(-r.w * 0.3, Math.min(r.w * 0.3, cross));
    if (this.runT > 0) this.dir = (this.x - this.dangerX) * smp.dx + (this.z - this.dangerZ) * smp.dz >= 0 ? 1 : -1;
  }
  /** End of this road: carry on into a connected one (mostly straight on, sometimes turning; away from danger when running). */
  private nextRoad(world: World, atEnd: boolean): boolean {
    const r = this.road, n = r.p.length;
    if (n < 2) return false;
    const P = atEnd ? r.p[n - 1] : r.p[0], Q = atEnd ? r.p[n - 2] : r.p[1];
    let tx = P[0] - Q[0], tz = P[1] - Q[1];
    const tl = Math.hypot(tx, tz) || 1; tx /= tl; tz /= tl;
    let best = -Infinity, pick2: { r: RoadData; start: boolean } | null = null;
    for (const r2 of roadsNear(world, P[0], P[1])) {
      if (r2 === r || r2.p.length < 2) continue;
      for (const start of [true, false]) {
        const E = start ? r2.p[0] : r2.p[r2.p.length - 1], F = start ? r2.p[1] : r2.p[r2.p.length - 2];
        if (Math.hypot(E[0] - P[0], E[1] - P[1]) > 4) continue;
        let dx = F[0] - E[0], dz = F[1] - E[1];
        const dl = Math.hypot(dx, dz) || 1; dx /= dl; dz /= dl;
        let sc = dx * tx + dz * tz + Math.random() * 0.9;
        if (this.runT > 0) sc += 2 * (dx * (P[0] - this.dangerX) + dz * (P[1] - this.dangerZ)) / (Math.hypot(P[0] - this.dangerX, P[1] - this.dangerZ) || 1);
        if (sc > best) { best = sc; pick2 = { r: r2, start }; }
      }
    }
    if (!pick2) return false;
    const r2 = pick2.r, physSide = (this.side || (Math.random() < 0.5 ? 1 : -1)) * this.dir;
    this.road = r2; this.cum = cumulative(r2.p as P2[]);
    this.dir = pick2.start ? 1 : -1;
    this.s = pick2.start ? 0 : this.cum[this.cum.length - 1];
    this.side = r2.d ? physSide * this.dir : 0;
    this.offset = r2.d ? r2.w / 2 + 1.4 + Math.random() * 0.8 : (Math.random() - 0.5) * r2.w * 0.5;
    return true;
  }

  /** Knock over (hit by a vehicle). */
  spinRate = 0; tumble = 0;
  hit(vx: number, vz: number) {
    if (this.down > 0) return false;
    const sp = Math.hypot(vx, vz);
    this.down = 0.0001;
    // thrown ahead of the car (never slower than it, or the car drives through the body) and a little to one side
    const sx = -vz / (sp || 1), sz = vx / (sp || 1), side = (Math.random() < 0.5 ? -1 : 1) * Math.min(3, sp * 0.18);
    this.vx = vx * 1.04 + sx * side; this.vz = vz * 1.04 + sz * side; this.vy = 1.5 + sp * 0.22;
    if (sp > 9) { this.killed = true; this.hp = 0; }
    this.spinRate = sp > 6 ? sp * (0.9 + Math.random() * 0.5) : 0;   // fast hits send people tumbling
    this.tumble = 0;
    return true;
  }

  /** the world this person walks in (ground height under the feet in sync()) */
  private ground: World | null = null;
  private lastGround = 0.08; private stepDown = false;
  update(dt: number, world: World) {
    this.ground = world;
    if (this.down > 0) {
      this.down += dt;
      this.x += this.vx * dt; this.z += this.vz * dt; this.y += this.vy * dt;
      this.vy -= 9.8 * dt;
      const gy = world.heightAt(this.x, this.z, this.y);   // road, kerbed footpath or lawn: lands on what is there
      if (this.y <= gy) { this.y = gy; this.vy = 0; this.vx *= 0.8; this.vz *= 0.8; }
      const p = { x: this.x, z: this.z };
      world.resolveCircle(p, 0.3);
      this.x = p.x; this.z = p.z;
      if (!this.human.dying) {
        const c = Math.cos(this.h), sn = Math.sin(this.h);
        if (this.down < 0.02) this.human.setFall(this.vx * c + this.vz * sn, -this.vx * sn + this.vz * c);
        if (this.spinRate > 0) {   // tumbling through the air, then settles flat on the ground
          if (this.y > 0.01) this.tumble += this.spinRate * dt;
          else {
            const rest = Math.PI / 2 + Math.round((this.tumble - Math.PI / 2) / (Math.PI * 2)) * Math.PI * 2;
            this.tumble += (rest - this.tumble) * Math.min(1, dt * 7);
          }
          this.human.tumbleTo(this.tumble);
        } else this.human.lieDown(this.down);
      } else this.human.animate(dt, 0);
      if (this.down > (this.killed ? 45 : 9)) this.dead = true;
      this.sync();
      return;
    }
    let mvx: number, mvz: number, spd = this.speed;
    this.reactCool -= dt;
    this.human.flinch *= Math.exp(-dt * 7);
    // gunfire heard a moment ago: now they act on it
    if (this.reactIn > 0 && (this.reactIn -= dt) <= 0) {
      if (!(this.reactKind === 'cover' && !this.armed && this.findCover(world, this.reactX, this.reactZ))) this.panic(this.reactX, this.reactZ);
    }
    if (this.coverT > 0 && this.surrenderT <= 0 && this.angryT <= 0) {   // to the cover spot, then crouch there
      this.coverT -= dt; this.away = true; this.pauseT = 0;
      const dx = this.coverX - this.x, dz = this.coverZ - this.z, l = Math.hypot(dx, dz);
      if (l < 0.45) this.cowering = true;
      const want = this.cowering ? 0 : Math.min(this.runSp, 1 + l * 3);
      this.curSpd += (want - this.curSpd) * Math.min(1, dt * 6);
      if (l > 0.01) { this.x += (dx / l) * Math.min(l, this.curSpd * dt); this.z += (dz / l) * Math.min(l, this.curSpd * dt); }
      // crouched facing the wall (back to the danger is the instinct); running there: face the way they run
      if (this.cowering) { mvx = this.coverX - this.reactX; mvz = this.coverZ - this.reactZ; } else { mvx = dx; mvz = dz; }
      if (this.coverT <= 0) { this.cowering = false; this.panic(this.reactX, this.reactZ); }   // a lull: now run for it
    } else if (this.surrenderT > 0) {   // hands up, facing the gun; then run
      this.surrenderT -= dt;
      this.curSpd += (0 - this.curSpd) * Math.min(1, dt * 8);
      mvx = this.fleeX - this.x; mvz = this.fleeZ - this.z;
      if (this.surrenderT <= 0) this.panic(this.fleeX, this.fleeZ);
      this.away = true;
    } else if (this.angryT > 0 && this.target) {   // going for the player
      this.angryT -= dt; this.away = true; this.runT = 0;
      let dx = this.target.x - this.x, dz = this.target.z - this.z;
      const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      this.pushIn -= dt;
      const kd = this.pushIn > 0 ? Math.min(this.keepDist, 3) : this.keepDist;   // no clear shot: close in
      let want = l > kd ? (l > kd + 4 ? this.runSp : 2.2) : 0, mx = dx, mz = dz;
      // armed and in range: side-step now and then instead of standing like a post
      if (this.armed && l < kd + 3) {
        this.strafeT -= dt;
        if (this.strafeT <= 0) { this.strafeT = 1 + Math.random() * 2; this.strafeSign = Math.random() < 0.5 ? 1 : -1; this.strafeOn = Math.random() < 0.65; }
        if (this.strafeOn) { mx = -dz * this.strafeSign; mz = dx * this.strafeSign; want = 1.1; }
      }
      if (this.detourT > 0) { const k = this.detourSign, ox = mx; mx = mx * 0.25 - mz * k; mz = mz * 0.25 + ox * k; const ml = Math.hypot(mx, mz) || 1; mx /= ml; mz /= ml; want = Math.max(want, 2); }
      this.curSpd += (want - this.curSpd) * Math.min(1, dt * 6);
      this.x += mx * this.curSpd * dt; this.z += mz * this.curSpd * dt;
      // face the target, turned a little towards where the feet are going
      mvx = dx + (mx - dx) * 0.35; mvz = dz + (mz - dz) * 0.35;
      if (l > (this.cop ? 120 : 60)) this.angryT = 0;
    } else if (this.fleeT > 0) {   // sprinting straight away (dodging a car, scattering from close danger)
      this.fleeT -= dt; this.away = true;
      mvx = this.fleeX; mvz = this.fleeZ; spd = this.runSp * 1.05;
      if (this.detourT > 0) { const k = this.detourSign, ox = mvx; mvx = mvx * 0.3 - mvz * k; mvz = mvz * 0.3 + ox * k; const ml = Math.hypot(mvx, mvz) || 1; mvx /= ml; mvz /= ml; }
      this.curSpd += (spd - this.curSpd) * Math.min(1, dt * 5);
      this.x += mvx * this.curSpd * dt; this.z += mvz * this.curSpd * dt;
      this.pauseT = 0;
    } else {
      if (this.away) { this.away = false; this.rejoin(world); }
      const running = this.runT > 0;
      if (running) { this.runT -= dt; this.pauseT = 0; this.chatWith = null; }
      const L = this.cum[this.cum.length - 1];
      // stop now and then (look around, wait, chat), then walk on; scared: run along the footpath
      let target = running ? this.runSp : this.speed;
      if (running) { /* no stopping */ }
      else if (this.pauseT > 0) { this.pauseT -= dt; target = 0; }
      else if ((this.nextPause -= dt) < 0) {
        const pm = ROLES[this.role].pause;
        this.pauseT = (2 + Math.random() * 6) * (this.role === 'vendor' ? 5 : this.role === 'tourist' ? 1.6 : 1);
        this.nextPause = (12 + Math.random() * 30) / pm;
      }
      if (this.hp < this.maxHp * 0.55) target *= 0.55;   // wounded: limping
      // a sharp change of direction is made slowly, nearly on the spot
      const turnErr = Math.abs(this.turnErr);
      target *= turnErr > 1.2 ? (running ? 0.5 : 0.12) : turnErr > 0.5 ? (running ? 0.8 : 0.55) : 1;
      this.curSpd += (target - this.curSpd) * Math.min(1, dt * (target < this.curSpd ? 4 : running ? 4 : 2.2));
      spd = this.curSpd;
      this.s += this.dir * spd * dt;
      if (this.s > L || this.s < 0) {
        const atEnd = this.s > L;
        this.s = Math.max(0, Math.min(L, this.s));
        if (!this.nextRoad(world, atEnd)) this.dir *= -1;   // dead end: turn round
      }
      const smp = sampleAt(this.road.p as P2[], this.cum, this.s);
      const sd = this.side || 1;
      // a side-step to pass someone fades out again
      const nk = Math.exp(-dt * 1.4); this.nudgeX *= nk; this.nudgeZ *= nk;
      const tx = smp.x - smp.dz * this.offset * sd + this.nudgeX, tz = smp.z + smp.dx * this.offset * sd + this.nudgeZ;
      mvx = tx - this.x; mvz = tz - this.z;
      const l = Math.hypot(mvx, mvz) || 1;
      const step = Math.min(l, Math.max(spd, 0.2) * dt * 1.6);
      if (l > 0.02) { this.x += (mvx / l) * step; this.z += (mvz / l) * step; }
      mvx /= l; mvz /= l;
      if (l < 0.05) { mvx = Math.cos(this.h); mvz = Math.sin(this.h); }   // standing: keep facing
      // standing next to someone: turn to them (looks like a chat)
      if (this.pauseT > 0 && this.chatWith) { mvx = this.chatWith.x - this.x; mvz = this.chatWith.z - this.z; }
      // something loud happened (a crash): stand and stare at it for a moment
      if (this.watchT > 0) { this.watchT -= dt; if (!running) { mvx = this.watchX - this.x; mvz = this.watchZ - this.z; } }
    }
    const p = { x: this.x, z: this.z };
    if (world.resolveCircle(p, 0.3).hit) {
      if (this.fleeT > 0 || this.angryT > 0) { if (this.detourT <= 0) this.detourSign = Math.random() < 0.5 ? 1 : -1; this.detourT = 0.8; }   // round the wall
      else if (this.blockT <= 0) { this.dir *= -1; this.blockT = 1.5; }
    }
    this.blockT -= dt; this.detourT -= dt;
    this.x = p.x; this.z = p.z;
    // human turn speed: quick for small corrections, ~3 rad/s when turning round; banking into the turn
    this.turnTo(Math.atan2(mvz, mvx), dt, this.fleeT > 0 || this.angryT > 0 || this.surrenderT > 0 || this.runT > 0 || this.coverT > 0 ? 7 : 3.2);
    this.human.animate(dt, this.curSpd);
    this.sync();
  }

  /** Shot or blast. Returns true when this kills them. */
  damage(dmg: number, dx: number, dz: number, push = 1.5): boolean {
    if (this.killed) return false;
    this.hp -= dmg;
    if (this.hp > 0) {
      // the hit: a jolt back, half a step pushed, legs slow for a moment
      this.human.flinch = 0.2 + Math.min(0.2, dmg * 0.006);
      const dl = Math.hypot(dx, dz) || 1; this.x += (dx / dl) * 0.18; this.z += (dz / dl) * 0.18; this.curSpd *= 0.35;
      this.coverT = 0; this.cowering = false; this.reactIn = 0;
      if (this.cop) return false;   // trained: keeps going
      // wounded: most run, the brave ones come for you
      if (this.brave && this.hp > 40) { this.angryT = 14; this.fleeT = 0; this.surrenderT = 0; }
      else this.panic(this.x - dx, this.z - dz);
      return false;
    }
    this.killed = true;
    if (this.down > 0) return true;
    this.down = 0.0001;
    this.vx = dx * push; this.vz = dz * push; this.vy = push > 4 ? 4 : 0;
    if (push <= 4) { this.vx *= 0.25; this.vz *= 0.25; this.human.die(); }   // shot: crumple with the death animation
    return true;
  }

  /** Run away from a danger point for several seconds: along the footpath, or straight away when it is close. */
  panic(fromX: number, fromZ: number) {
    if (this.down > 0 || this.angryT > 0) return;
    this.surrenderT = 0;
    if (this.armed && Math.hypot(this.x - fromX, this.z - fromZ) < 30) { this.angryT = 14; this.fleeT = 0; this.runT = 0; return; }   // armed: fights back
    this.dangerX = fromX; this.dangerZ = fromZ;
    const dist = Math.hypot(this.x - fromX, this.z - fromZ);
    if (dist < 7 || Math.random() < 0.2 || !this.road) {
      let dx = this.x - fromX, dz = this.z - fromZ; const l = dist || 1;
      dx /= l; dz /= l;
      const a = (Math.random() - 0.5) * 0.8, c = Math.cos(a), s = Math.sin(a);
      this.fleeX = dx * c - dz * s; this.fleeZ = dx * s + dz * c; this.fleeT = dist < 7 ? 1.5 + Math.random() * 2 : 4 + Math.random() * 4;
      this.runT = 6 + Math.random() * 6;   // then keep running along the footpath
      return;
    }
    if (this.fleeT > 0) return;
    if (!this.away) {
      const smp = sampleAt(this.road.p as P2[], this.cum, this.s);
      this.dir = (this.x - fromX) * smp.dx + (this.z - fromZ) * smp.dz >= 0 ? 1 : -1;
    }
    this.runT = 7 + Math.random() * 7; this.pauseT = 0; this.chatWith = null;
  }

  watchT = 0; watchX = 0; watchZ = 0;
  /** A crash nearby: stop and turn to look (after a short reaction delay); right next to it, jump back and run. */
  startle(x: number, z: number) {
    if (this.down > 0 || this.angryT > 0 || this.fleeT > 0 || this.runT > 0 || this.surrenderT > 0) return;
    const d = Math.hypot(this.x - x, this.z - z);
    if (d < 6) { this.panic(x, z); return; }
    this.watchX = x; this.watchZ = z; this.watchT = 2 + Math.random() * 3;
    this.pauseT = Math.max(this.pauseT, this.watchT); this.chatWith = null;
  }

  flee(fromX: number, fromZ: number, dirX: number, dirZ: number) {
    if (this.down > 0 || this.fleeT > 0) return;
    // step sideways, away from the vehicle's path
    let sx = -dirZ, sz = dirX;
    if ((this.x - fromX) * sx + (this.z - fromZ) * sz < 0) { sx = -sx; sz = -sz; }
    this.fleeX = sx; this.fleeZ = sz; this.fleeT = 0.9;
  }

  sync() {
    // stand on the surface under the feet (road, 15 cm kerbed footpath, lawn, hall floor); a kerb is stepped up or
    // down over a few frames rather than in one jump
    // down over a few frames rather than in one jump. Someone placed higher by other code (a guard on a porch top,
    // a gallery) is not standing on the ground surface and is left where they were put.
    if (this.down <= 0) {
      const gy = this.ground ? this.ground.heightAt(this.x, this.z, this.y) : 0.08;
      const dy = gy - this.y;
      const onGround = this.stepDown || Math.abs(this.y - this.lastGround) < 0.03;
      this.stepDown = false;
      if (dy > 0) this.y = dy < 0.005 || dy > 0.5 ? gy : this.y + dy * 0.4;   // up a kerb / never inside the ground
      else if (onGround && dy > -0.3) {   // down off a kerb
        if (dy > -0.005) this.y = gy; else { this.y += dy * 0.4; this.stepDown = true; }
      }
      this.lastGround = gy;
    }
    this.human.group.position.set(this.x, this.y, this.z);
    this.human.group.rotation.y = -this.h;
    if (this.human.dress && this.human.group.visible) this.human.placeHat();
  }
}
