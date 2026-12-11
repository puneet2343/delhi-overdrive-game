/* One place that says how every vehicle is built and how it drives.

   Each model file (public/assets/models/<file>.glb) gets an entry: real-world engine (power, torque and where in the
   rev range they come), gearbox ratios, final drive, driven wheels and differential, kerb weight, centre of mass,
   size, tyres, brakes, steering, suspension, aerodynamic drag, sound profile and camera distance. A vehicle type
   (car, sport, bike, bus ...) has a class default; a model entry only lists what differs.

   The physics (vehicles.ts drive()) never uses made-up "acceleration" numbers: the engine's torque at its current
   revs goes through the gear and final drive to the driven wheels, minus what the tyres can't hold, against drag,
   rolling resistance and the slope. 0-100 times and top speeds come out of that.

   Engine power: Puneet asked for every vehicle to have 1.5x its real engine power (POWER_MULT). It multiplies the
   engine's torque only. Weight, gearing, grip, drag and the rev limit stay real, so a supercar is still a supercar,
   an SUV still an SUV, and a top speed set by drag rises only by the cube root (about +14 %). Electronic limiters
   that real cars have (250 km/h German saloons, governed buses) stay. */

import type { VType } from './vehicles';

export const POWER_MULT = 1.5;
/** air density (kg/m^3), rolling resistance coefficient on tarmac, gravity */
export const RHO = 1.2, CRR = 0.012, G = 9.8;

export type Drivetrain = 'f' | 'r' | 'a';
/** open: equal torque left/right (a spinning wheel robs the other); lsd: locks up to a ratio; locked: solid axle */
export type Diff = 'open' | 'lsd' | 'locked';
export type Box = 'auto' | 'dct' | 'manual' | 'cvt' | 'single';
export type SoundProfile = 'i3' | 'i4' | 'i4turbo' | 'diesel' | 'v6' | 'v8' | 'v12' | 'single' | 'scooter' | 'auto3w' | 'electric' | 'bigdiesel';
export type VClass = 'hatch' | 'sedan' | 'suv' | 'luxury' | 'sports' | 'super' | 'bike' | 'scooter' | 'auto' | 'erick' | 'bus' | 'truck' | 'police' | 'heli';

export interface Engine {
  /** peak power (kW) at rpm, peak torque (Nm) held between two rpm, idle and redline (rpm) */
  kw: number; kwRpm: number; nm: number; nmFrom: number; nmTo: number; idle: number; redline: number;
  /** engine braking strength (share of peak torque at the redline when you lift off), rev inertia (how fast it spins up) */
  brakeK: number; inertia: number;
}
export interface Gearbox {
  kind: Box; ratios: number[]; reverse: number; final: number;
  /** time a gear change cuts the drive (s); launch revs the clutch / converter lets it rise to (rpm) */
  shift: number; launch: number;
  /** torque converter: torque multiplied up to this much at a standstill (automatics only, 1 = none) */
  stall: number;
  /** electronic top-speed limiter (m/s), if any */
  limit?: number;
}
export interface Tyres {
  /** grip (1 = good road tyre, dry tarmac), cornering stiffness (Pacejka B), wheel radius (m) */
  mu: number; B: number; r: number;
}
export interface Suspension {
  /** natural frequency (Hz), damping ratio, body pitch / roll per m/s^2 (rad), wheel travel (m) */
  f: number; z: number; pitch: number; roll: number; travel: number;
  /** share of the roll stiffness at the front (more = more understeer) */
  rollFront: number;
}
export interface VehicleConfig {
  cls: VClass;
  name: string;
  /** kerb weight + driver (kg) */
  kg: number;
  /** centre of mass height (m), share of the weight on the front axle */
  cgH: number; front: number;
  /** wheelbase, track (m), overall length / width for the collision box when the model gives none */
  wheelbase: number; track: number; length: number; width: number;
  engine: Engine;
  box: Gearbox;
  drive: Drivetrain; diff: Diff;
  /** AWD: share of torque sent to the front with grip everywhere */
  awdFront: number;
  tyres: Tyres;
  /** best braking (m/s^2, before tyre limit), share of braking on the front, ABS fitted */
  brake: number; brakeFront: number; abs: boolean;
  /** road-wheel lock (rad), steering-wheel turns lock to lock (animates the steering wheel), stability control 0..10 */
  lock: number; turns: number; esc: number;
  susp: Suspension;
  /** drag coefficient x frontal area (m^2) */
  cdA: number;
  /** damage it takes before it burns (gunfire / blasts) */
  hp: number;
  sound: SoundProfile;
  cam: { dist: number; height: number };
}

/* ---- class defaults ---- */
const sedanBox = (r: number[], final: number, kind: Box = 'auto', limit?: number): Gearbox =>
  ({ kind, ratios: r, reverse: r[0] * 0.95, final, shift: kind === 'dct' ? 0.12 : kind === 'manual' ? 0.32 : 0.22, launch: kind === 'auto' ? 2300 : 2800, stall: kind === 'auto' ? 1.9 : 1, limit });

const BASE: Record<VClass, VehicleConfig> = {
  hatch: {
    cls: 'hatch', name: 'Hatchback', kg: 1000, cgH: 0.55, front: 0.62, wheelbase: 2.43, track: 1.45, length: 3.7, width: 1.65,
    engine: { kw: 61, kwRpm: 6000, nm: 113, nmFrom: 4200, nmTo: 4400, idle: 800, redline: 6300, brakeK: 0.22, inertia: 1 },
    box: sedanBox([3.545, 1.904, 1.28, 0.966, 0.757], 4.235, 'manual'), drive: 'f', diff: 'open', awdFront: 0.5,
    tyres: { mu: 0.9, B: 10.5, r: 0.29 }, brake: 8.6, brakeFront: 0.68, abs: true, lock: 0.6, turns: 3.0, esc: 5,
    susp: { f: 1.2, z: 0.3, pitch: 0.0055, roll: 0.012, travel: 0.13, rollFront: 0.62 }, cdA: 0.72, hp: 260, sound: 'i3', cam: { dist: 7.0, height: 2.9 },
  },
  sedan: {
    cls: 'sedan', name: 'Sedan', kg: 1250, cgH: 0.54, front: 0.61, wheelbase: 2.65, track: 1.5, length: 4.5, width: 1.73,
    engine: { kw: 77, kwRpm: 6000, nm: 138, nmFrom: 4400, nmTo: 4400, idle: 750, redline: 6300, brakeK: 0.22, inertia: 1 },
    box: sedanBox([3.545, 1.904, 1.28, 0.966, 0.757], 4.188, 'manual'), drive: 'f', diff: 'open', awdFront: 0.5,
    tyres: { mu: 0.92, B: 10.5, r: 0.31 }, brake: 8.8, brakeFront: 0.68, abs: true, lock: 0.58, turns: 2.9, esc: 5,
    susp: { f: 1.2, z: 0.32, pitch: 0.005, roll: 0.01, travel: 0.12, rollFront: 0.6 }, cdA: 0.66, hp: 300, sound: 'i4', cam: { dist: 7.6, height: 2.9 },
  },
  suv: {
    cls: 'suv', name: 'SUV', kg: 2200, cgH: 0.74, front: 0.56, wheelbase: 2.8, track: 1.6, length: 4.85, width: 1.86,
    engine: { kw: 150, kwRpm: 3400, nm: 500, nmFrom: 1600, nmTo: 2800, idle: 750, redline: 4400, brakeK: 0.3, inertia: 1.3 },
    box: sedanBox([3.6, 2.09, 1.49, 1.0, 0.69, 0.58], 3.909), drive: 'a', diff: 'open', awdFront: 0.45,
    tyres: { mu: 0.88, B: 9.5, r: 0.38 }, brake: 8.2, brakeFront: 0.66, abs: true, lock: 0.57, turns: 3.3, esc: 5,
    susp: { f: 1.0, z: 0.28, pitch: 0.0058, roll: 0.013, travel: 0.14, rollFront: 0.62 }, cdA: 1.1, hp: 560, sound: 'diesel', cam: { dist: 8.2, height: 3.3 },
  },
  luxury: {
    cls: 'luxury', name: 'Luxury saloon', kg: 2150, cgH: 0.55, front: 0.52, wheelbase: 3.1, track: 1.63, length: 5.2, width: 1.9,
    engine: { kw: 330, kwRpm: 5500, nm: 650, nmFrom: 1800, nmTo: 4500, idle: 650, redline: 6500, brakeK: 0.2, inertia: 1.2 },
    box: sedanBox([5.0, 3.2, 2.14, 1.72, 1.31, 1.0, 0.82, 0.64], 2.81, 'auto', 250 / 3.6), drive: 'r', diff: 'lsd', awdFront: 0.4,
    tyres: { mu: 1.0, B: 10, r: 0.35 }, brake: 9.8, brakeFront: 0.64, abs: true, lock: 0.55, turns: 2.7, esc: 5,
    susp: { f: 1.12, z: 0.33, pitch: 0.0036, roll: 0.0072, travel: 0.1, rollFront: 0.58 }, cdA: 0.68, hp: 500, sound: 'v8', cam: { dist: 8.2, height: 2.9 },
  },
  sports: {
    cls: 'sports', name: 'Sports car', kg: 1600, cgH: 0.48, front: 0.52, wheelbase: 2.81, track: 1.6, length: 4.67, width: 1.87,
    engine: { kw: 317, kwRpm: 6250, nm: 550, nmFrom: 2350, nmTo: 5500, idle: 800, redline: 7600, brakeK: 0.24, inertia: 0.8 },
    box: sedanBox([4.81, 2.59, 1.70, 1.28, 1.0, 0.84, 0.67], 3.15, 'dct', 250 / 3.6), drive: 'r', diff: 'lsd', awdFront: 0.4,
    tyres: { mu: 1.08, B: 11.5, r: 0.34 }, brake: 10.5, brakeFront: 0.62, abs: true, lock: 0.52, turns: 2.3, esc: 3,
    susp: { f: 1.8, z: 0.42, pitch: 0.0021, roll: 0.0043, travel: 0.08, rollFront: 0.55 }, cdA: 0.65, hp: 360, sound: 'i4turbo', cam: { dist: 7.2, height: 2.5 },
  },
  super: {
    cls: 'super', name: 'Supercar', kg: 1700, cgH: 0.42, front: 0.43, wheelbase: 2.7, track: 1.7, length: 4.8, width: 2.03,
    engine: { kw: 515, kwRpm: 8400, nm: 690, nmFrom: 5500, nmTo: 5500, idle: 900, redline: 8500, brakeK: 0.26, inertia: 0.7 },
    box: sedanBox([3.91, 2.44, 1.81, 1.46, 1.19, 0.97, 0.89], 2.86, 'dct'), drive: 'a', diff: 'lsd', awdFront: 0.3,
    tyres: { mu: 1.15, B: 12, r: 0.35 }, brake: 11.5, brakeFront: 0.6, abs: true, lock: 0.52, turns: 2.2, esc: 2,
    susp: { f: 2.0, z: 0.45, pitch: 0.0017, roll: 0.0034, travel: 0.07, rollFront: 0.52 }, cdA: 0.66, hp: 360, sound: 'v12', cam: { dist: 7.2, height: 2.5 },
  },
  police: {
    cls: 'police', name: 'Police Car', kg: 2100, cgH: 0.7, front: 0.55, wheelbase: 3.03, track: 1.7, length: 5.05, width: 2.0,
    engine: { kw: 224, kwRpm: 6500, nm: 380, nmFrom: 4000, nmTo: 4000, idle: 700, redline: 6800, brakeK: 0.24, inertia: 1.1 },
    box: sedanBox([4.7, 2.99, 2.15, 1.77, 1.52, 1.28, 1.0, 0.85, 0.69, 0.64], 3.39, 'auto', 210 / 3.6), drive: 'a', diff: 'open', awdFront: 0.4,
    tyres: { mu: 1.0, B: 10, r: 0.37 }, brake: 9.2, brakeFront: 0.66, abs: true, lock: 0.56, turns: 3.0, esc: 5,
    susp: { f: 1.25, z: 0.33, pitch: 0.0045, roll: 0.0095, travel: 0.12, rollFront: 0.6 }, cdA: 1.05, hp: 400, sound: 'v6', cam: { dist: 7.8, height: 3.0 },
  },
  bike: {
    cls: 'bike', name: 'Motorbike', kg: 200, cgH: 0.65, front: 0.48, wheelbase: 1.33, track: 0.0, length: 2.0, width: 0.75,
    engine: { kw: 9.9, kwRpm: 9000, nm: 11.4, nmFrom: 7500, nmTo: 7500, idle: 1300, redline: 9800, brakeK: 0.3, inertia: 0.5 },
    box: { kind: 'manual', ratios: [2.833, 1.875, 1.364, 1.143, 0.957], reverse: 0, final: 3.35 * 2.93, shift: 0.16, launch: 4500, stall: 1 },
    drive: 'r', diff: 'locked', awdFront: 0, tyres: { mu: 1.0, B: 11, r: 0.29 }, brake: 8.5, brakeFront: 0.75, abs: false, lock: 0.55, turns: 0.2, esc: 10,
    susp: { f: 1.6, z: 0.35, pitch: 0.008, roll: 0, travel: 0.12, rollFront: 0.5 }, cdA: 0.55, hp: 170, sound: 'single', cam: { dist: 5.5, height: 2.4 },
  },
  scooter: {
    cls: 'scooter', name: 'Scooter', kg: 180, cgH: 0.6, front: 0.42, wheelbase: 1.26, track: 0, length: 1.85, width: 0.7,
    engine: { kw: 5.8, kwRpm: 8000, nm: 8.9, nmFrom: 5500, nmTo: 5500, idle: 1400, redline: 8500, brakeK: 0.15, inertia: 0.5 },
    box: { kind: 'cvt', ratios: [2.6, 0.85], reverse: 0, final: 10.5, shift: 0, launch: 5200, stall: 1 },
    drive: 'r', diff: 'locked', awdFront: 0, tyres: { mu: 0.95, B: 10, r: 0.24 }, brake: 7.5, brakeFront: 0.6, abs: false, lock: 0.6, turns: 0.2, esc: 10,
    susp: { f: 1.5, z: 0.35, pitch: 0.009, roll: 0, travel: 0.1, rollFront: 0.5 }, cdA: 0.6, hp: 150, sound: 'scooter', cam: { dist: 5.3, height: 2.3 },
  },
  auto: {
    cls: 'auto', name: 'Auto Rickshaw', kg: 520, cgH: 0.62, front: 0.3, wheelbase: 2.0, track: 1.15, length: 2.65, width: 1.3,
    engine: { kw: 7.8, kwRpm: 5000, nm: 16.7, nmFrom: 4000, nmTo: 4000, idle: 1100, redline: 5600, brakeK: 0.3, inertia: 0.7 },
    box: { kind: 'manual', ratios: [3.2, 2.0, 1.4, 1.0], reverse: 3.4, final: 6.1, shift: 0.38, launch: 2600, stall: 1 },
    drive: 'r', diff: 'open', awdFront: 0, tyres: { mu: 0.8, B: 9, r: 0.22 }, brake: 6.5, brakeFront: 0.35, abs: false, lock: 0.62, turns: 0.4, esc: 3,
    susp: { f: 1.6, z: 0.25, pitch: 0.008, roll: 0.02, travel: 0.1, rollFront: 0.3 }, cdA: 1.4, hp: 220, sound: 'auto3w', cam: { dist: 6.5, height: 2.8 },
  },
  erick: {
    cls: 'erick', name: 'E-Rickshaw', kg: 600, cgH: 0.65, front: 0.35, wheelbase: 1.95, track: 1.1, length: 2.7, width: 1.0,
    engine: { kw: 1.5, kwRpm: 2600, nm: 24, nmFrom: 0, nmTo: 600, idle: 0, redline: 3200, brakeK: 0.1, inertia: 0.4 },
    box: { kind: 'single', ratios: [1], reverse: 1, final: 10, shift: 0, launch: 0, stall: 1, limit: 25 / 3.6 },
    drive: 'r', diff: 'open', awdFront: 0, tyres: { mu: 0.75, B: 9, r: 0.22 }, brake: 5.5, brakeFront: 0.4, abs: false, lock: 0.6, turns: 0.4, esc: 3,
    susp: { f: 1.4, z: 0.25, pitch: 0.008, roll: 0.02, travel: 0.1, rollFront: 0.35 }, cdA: 1.3, hp: 200, sound: 'electric', cam: { dist: 6.5, height: 2.8 },
  },
  bus: {
    cls: 'bus', name: 'City Bus', kg: 14500, cgH: 1.15, front: 0.36, wheelbase: 6.2, track: 2.05, length: 12, width: 2.55,
    engine: { kw: 170, kwRpm: 2200, nm: 900, nmFrom: 1200, nmTo: 1600, idle: 600, redline: 2500, brakeK: 0.35, inertia: 2.2 },
    box: { kind: 'auto', ratios: [3.36, 1.91, 1.42, 1.0, 0.72], reverse: 4.0, final: 5.57, shift: 0.55, launch: 1300, stall: 2.2, limit: 72 / 3.6 },
    drive: 'r', diff: 'open', awdFront: 0, tyres: { mu: 0.8, B: 8, r: 0.5 }, brake: 5.2, brakeFront: 0.55, abs: true, lock: 0.6, turns: 4.5, esc: 6,
    susp: { f: 1.0, z: 0.3, pitch: 0.007, roll: 0.012, travel: 0.12, rollFront: 0.5 }, cdA: 6.5, hp: 650, sound: 'bigdiesel', cam: { dist: 15, height: 5.5 },
  },
  truck: {
    cls: 'truck', name: 'Goods Truck', kg: 4800, cgH: 1.0, front: 0.48, wheelbase: 3.4, track: 1.7, length: 6.5, width: 2.1,
    engine: { kw: 110, kwRpm: 2800, nm: 400, nmFrom: 1400, nmTo: 2400, idle: 650, redline: 3200, brakeK: 0.32, inertia: 1.8 },
    box: { kind: 'manual', ratios: [5.05, 2.75, 1.63, 1.0, 0.77], reverse: 5.1, final: 4.3, shift: 0.55, launch: 1400, stall: 1, limit: 100 / 3.6 },
    drive: 'r', diff: 'open', awdFront: 0, tyres: { mu: 0.8, B: 8.5, r: 0.42 }, brake: 5.6, brakeFront: 0.6, abs: true, lock: 0.6, turns: 4.0, esc: 6,
    susp: { f: 1.3, z: 0.3, pitch: 0.006, roll: 0.012, travel: 0.12, rollFront: 0.55 }, cdA: 4.6, hp: 600, sound: 'bigdiesel', cam: { dist: 12, height: 4.8 },
  },
  heli: {
    cls: 'heli', name: 'Helicopter', kg: 2900, cgH: 1.2, front: 0.5, wheelbase: 3, track: 2, length: 12.2, width: 2.6,
    engine: { kw: 600, kwRpm: 6000, nm: 1000, nmFrom: 3000, nmTo: 6000, idle: 0, redline: 6000, brakeK: 0, inertia: 1 },
    box: { kind: 'single', ratios: [1], reverse: 1, final: 1, shift: 0, launch: 0, stall: 1 }, drive: 'a', diff: 'locked', awdFront: 0.5,
    tyres: { mu: 0.6, B: 8, r: 0.3 }, brake: 4, brakeFront: 0.5, abs: false, lock: 0.5, turns: 1, esc: 0,
    susp: { f: 1.4, z: 0.35, pitch: 0.0042, roll: 0.0085, travel: 0.1, rollFront: 0.5 }, cdA: 3, hp: 520, sound: 'v6', cam: { dist: 19, height: 6.5 },
  },
};

/** the class a vehicle type uses when its model has no entry of its own */
export const TYPE_CLASS: Record<VType, VClass> = {
  car: 'sedan', sport: 'super', police: 'police', bike: 'bike', bus: 'bus', truck: 'truck', auto: 'auto', erick: 'erick', heli: 'heli',
};

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? Partial<T[K]> : T[K] };

/* ---- every model, from the real car's published figures (approximate where makers don't say) ---- */
export const MODELS: Record<string, { cls: VClass } & DeepPartial<VehicleConfig>> = {
  // 1.5 l K15 petrol, 77 kW / 138 Nm, 5-speed manual, ~1.1 t
  ciaz: { cls: 'sedan', name: 'Maruti Suzuki Ciaz', kg: 1180, wheelbase: 2.65, length: 4.49, width: 1.73,
    tyres: { r: 0.3 }, susp: { f: 1.15, z: 0.32, pitch: 0.005, roll: 0.01, travel: 0.12 }, hp: 300, sound: 'i4' },
  // 1.2 l K12 petrol, 66 kW / 113 Nm, 5-speed manual, ~0.9 t, tall and narrow
  wagonr: { cls: 'hatch', name: 'Maruti Suzuki WagonR', kg: 960, cgH: 0.6, wheelbase: 2.44, length: 3.66, width: 1.62,
    engine: { kw: 66, nm: 113 }, box: { final: 4.4 }, cdA: 0.88, tyres: { mu: 0.86, r: 0.29 }, susp: { f: 1.2, z: 0.3, pitch: 0.0058, roll: 0.0125, travel: 0.13 }, cam: { dist: 7.0, height: 3.0 }, hp: 250, sound: 'i3' },
  // 1.0 TSI, 81 kW / 175 Nm from 1750, 6-speed auto
  polo: { cls: 'hatch', name: 'Volkswagen Polo', kg: 1130, cgH: 0.53, wheelbase: 2.47, length: 3.97, width: 1.68,
    engine: { kw: 81, kwRpm: 5000, nm: 175, nmFrom: 1750, nmTo: 4000, redline: 6000, idle: 750 },
    box: sedanBox([4.46, 2.51, 1.56, 1.14, 0.85, 0.67], 3.5), tyres: { mu: 0.94, r: 0.3 }, susp: { f: 1.35, z: 0.36, pitch: 0.0042, roll: 0.0085, travel: 0.11 }, cam: { dist: 7.2, height: 2.8 }, hp: 300, sound: 'i4turbo' },
  // 2.0 TSI, 140 kW / 320 Nm, 7-speed DSG, ~1.5 t
  superb: { cls: 'sedan', name: 'Skoda Superb', kg: 1580, wheelbase: 2.84, length: 4.86, width: 1.86,
    engine: { kw: 140, kwRpm: 5000, nm: 320, nmFrom: 1450, nmTo: 4200, redline: 6500, idle: 700 },
    box: sedanBox([3.56, 2.53, 1.59, 1.13, 0.89, 0.73, 0.6], 3.95, 'dct', 250 / 3.6),
    tyres: { mu: 0.97, r: 0.33 }, susp: { f: 1.2, z: 0.34, pitch: 0.004, roll: 0.008, travel: 0.1 }, cam: { dist: 8.0, height: 2.9 }, hp: 420, sound: 'i4turbo' },
  // 2.8 l diesel, 150 kW / 500 Nm, 6-speed auto, 4x4, ~2.2 t
  fortuner: { cls: 'suv', name: 'Toyota Fortuner', kg: 2250, wheelbase: 2.75, length: 4.8, width: 1.86, hp: 560 },
  // 2.0 bi-turbo diesel, 125 kW / 420 Nm, 10-speed auto, 4x4, ~2.4 t
  endeavour: { cls: 'suv', name: 'Ford Endeavour', kg: 2480, wheelbase: 2.85, length: 4.9, width: 1.87,
    engine: { kw: 125, kwRpm: 3750, nm: 420, nmFrom: 1750, nmTo: 2500, redline: 4600 },
    box: sedanBox([4.7, 2.99, 2.15, 1.77, 1.52, 1.28, 1.0, 0.85, 0.69, 0.64], 3.31), hp: 580 },
  // Range Rover Sport SVR (L494): 5.0 V8 supercharged, 423 kW / 700 Nm, 8-speed auto, 4x4, ~2.3 t, 283 km/h
  rangerover: { cls: 'suv', name: 'Range Rover Sport SVR', kg: 2310, cgH: 0.66, front: 0.52, wheelbase: 2.92, length: 4.88, width: 1.98,
    engine: { kw: 423, kwRpm: 6000, nm: 700, nmFrom: 3500, nmTo: 4000, redline: 6500, idle: 650, brakeK: 0.22 },
    box: sedanBox([4.71, 3.14, 2.11, 1.67, 1.29, 1.0, 0.84, 0.67], 3.31, 'auto', 283 / 3.6), diff: 'lsd', awdFront: 0.42,
    tyres: { mu: 0.92, B: 10, r: 0.39 }, brake: 8.8, susp: { f: 1.05, z: 0.3, pitch: 0.0052, roll: 0.011, travel: 0.12 }, cdA: 1.05, sound: 'v8' },
  // 6.6 V12 twin-turbo, 420 kW / 780 Nm from 1500, 8-speed auto, rear drive, ~2.5 t
  rolls: { cls: 'luxury', name: 'Rolls-Royce Ghost', kg: 2560, wheelbase: 3.3, length: 5.4, width: 1.95, front: 0.5, cgH: 0.56,
    engine: { kw: 420, kwRpm: 5250, nm: 780, nmFrom: 1500, nmTo: 5000, redline: 6000, idle: 600, brakeK: 0.16, inertia: 1.4 },
    box: sedanBox([4.71, 3.14, 2.11, 1.67, 1.29, 1.0, 0.84, 0.67], 2.81, 'auto', 250 / 3.6), tyres: { mu: 0.95, r: 0.37 }, brake: 9.2, turns: 3.0, esc: 6,
    susp: { f: 0.9, z: 0.27, pitch: 0.0043, roll: 0.0081, travel: 0.11 }, cdA: 0.78, hp: 600, sound: 'v12', cam: { dist: 8.6, height: 3.0 } },
  // AMG G 63: 4.0 V8 biturbo 430 kW / 850 Nm, 9-speed, 4x4, 2.56 t, brick-shaped (huge drag), 220 km/h limiter
  gclass: { cls: 'suv', name: 'Mercedes-AMG G 63', kg: 2560, cgH: 0.78, front: 0.53, wheelbase: 2.89, length: 4.87, width: 1.98,
    engine: { kw: 430, kwRpm: 6000, nm: 850, nmFrom: 2500, nmTo: 3500, redline: 6500, idle: 650, brakeK: 0.22 },
    box: sedanBox([5.35, 3.24, 2.25, 1.64, 1.21, 1.0, 0.87, 0.72, 0.6], 3.27, 'auto', 220 / 3.6), diff: 'lsd', awdFront: 0.4,
    tyres: { mu: 0.9, B: 9.5, r: 0.38 }, brake: 8.6, susp: { f: 1.25, z: 0.3, pitch: 0.0049, roll: 0.0127, travel: 0.13 }, cdA: 1.6, hp: 640, sound: 'v8' },
  // S 63 AMG (W221): 5.5 V8 386 kW / 900 Nm, 7-speed auto, rear drive, 2.1 t
  sclass: { cls: 'luxury', name: 'Mercedes S-Class', kg: 2150, wheelbase: 3.16, length: 5.1, width: 1.87,
    engine: { kw: 386, kwRpm: 5500, nm: 900, nmFrom: 2000, nmTo: 4500, redline: 6500 }, box: sedanBox([4.38, 2.86, 1.92, 1.37, 1.0, 0.82, 0.73], 2.65, 'auto', 250 / 3.6),
    sound: 'v8' },
  // 750i: 4.4 V8 330 kW / 650 Nm, 8-speed auto, rear drive, 2.0 t
  bmw7: { cls: 'luxury', name: 'BMW 7 Series', kg: 2060, wheelbase: 3.07, length: 5.07, width: 1.9, front: 0.51,
    susp: { f: 1.3, z: 0.36, pitch: 0.0035, roll: 0.0068, travel: 0.1 }, esc: 4, sound: 'v8' },
  // Urus: 4.0 V8 biturbo 478 kW / 850 Nm, 8-speed auto, 4x4, 2.2 t, 305 km/h
  urus: { cls: 'suv', name: 'Lamborghini Urus', kg: 2270, cgH: 0.62, front: 0.57, wheelbase: 3.0, length: 5.11, width: 2.02,
    engine: { kw: 478, kwRpm: 6000, nm: 850, nmFrom: 2250, nmTo: 4500, redline: 6800, idle: 750, brakeK: 0.24, inertia: 1 },
    box: sedanBox([5.0, 3.2, 2.14, 1.72, 1.31, 1.0, 0.82, 0.64], 3.12), diff: 'lsd', awdFront: 0.4,
    tyres: { mu: 1.12, B: 11, r: 0.38 }, brake: 11, lock: 0.54, turns: 2.4, esc: 3,
    susp: { f: 1.6, z: 0.42, pitch: 0.0024, roll: 0.0051, travel: 0.09 }, cdA: 1.1, hp: 500, sound: 'v8', cam: { dist: 8.2, height: 3.0 } },
  // Aventador LP 750-4 SV Roadster: 6.5 V12 552 kW @ 8400 / 690 Nm @ 5250, 7-speed ISR, 4x4, 1.65 t
  lambo: { cls: 'super', name: 'Lamborghini Aventador Roadster', kg: 1700,
    engine: { kw: 552, kwRpm: 8400, nm: 690, nmFrom: 5250, nmTo: 5250, redline: 8500 }, box: { shift: 0.09 }, cdA: 0.92 },   // big wing: drag + downforce
  // M4 (F82) Competition: 3.0 I6 twin-turbo 331 kW / 550 Nm, 7-speed DCT, rear drive, 1.6 t
  bmw: { cls: 'sports', name: 'BMW M4', kg: 1620, engine: { kw: 331, nm: 550 }, sound: 'i4turbo' },
  // SL 65 AMG (R230): 6.0 V12 biturbo 463 kW / 1000 Nm (limited), 5-speed auto, rear drive, 2.0 t
  merc: { cls: 'sports', name: 'Mercedes SL 65 AMG', kg: 2020, cgH: 0.5, front: 0.53, wheelbase: 2.56, length: 4.6, width: 1.83,
    engine: { kw: 463, kwRpm: 5000, nm: 1000, nmFrom: 2000, nmTo: 4000, redline: 6000, idle: 650, inertia: 1.1 },
    box: sedanBox([3.59, 2.19, 1.41, 1.0, 0.83], 2.82, 'auto', 250 / 3.6), tyres: { mu: 1.08, r: 0.33 }, brake: 10.8, sound: 'v12' },
  // police SUV (Explorer-type): 3.5 V6 224 kW / 380 Nm, 10-speed, 4x4
  dpolice: { cls: 'police', name: 'Police Car' },
  // Pulsar 135 LS: 135 cc single, 9.9 kW @ 9000 / 11.4 Nm @ 7500, 5-speed, ~125 kg + rider
  pulsar: { cls: 'bike', name: 'Motorbike' },
  scooter: { cls: 'scooter', name: 'Scooter' },
  // Bajaj RE-type CNG auto: 236 cc, 7.8 kW / 16.7 Nm, 4-speed, ~360 kg + driver + passengers
  auto1: { cls: 'auto', name: 'Auto Rickshaw' },
  auto2: { cls: 'auto', name: 'Auto Rickshaw' },
  auto3: { cls: 'auto', name: 'Auto Rickshaw' },
  // CNG low-floor city bus
  service: { cls: 'bus', name: 'City Bus' },
  bluebus: { cls: 'bus', name: 'City Bus', length: 10.5, wheelbase: 5.4 },
  bus: { cls: 'bus', name: 'City Bus' },
  // light goods truck: 3.0 l diesel 110 kW / 400 Nm, 5-speed
  truck: { cls: 'truck', name: 'Goods Truck' },
  ec135: { cls: 'heli', name: 'Helicopter' },
};

const cache = new Map<string, VehicleConfig>();
/** The full config for a vehicle: its model's entry over its class default (type's class when the model has none). */
export function vehicleConfig(type: VType, model?: string): VehicleConfig {
  const key = `${type}:${model ?? ''}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const m = model ? MODELS[model] : undefined;
  const base = BASE[m?.cls ?? TYPE_CLASS[type]];
  const c: VehicleConfig = { ...base };
  if (m) {
    for (const [k, v] of Object.entries(m) as [keyof VehicleConfig, unknown][]) {
      if (v && typeof v === 'object' && !Array.isArray(v)) (c as unknown as Record<string, unknown>)[k] = { ...(base[k] as object), ...(v as object) };
      else if (v !== undefined) (c as unknown as Record<string, unknown>)[k] = v;
    }
  }
  // police cars keep a police name whatever they're built on
  if (type === 'police') c.name = 'Police Car';
  cache.set(key, c);
  return c;
}

/* ---------------- engine maths ---------------- */

/** Engine torque (Nm, before POWER_MULT) at rpm with full throttle: climbs from idle to the plateau, holds it,
 *  then falls so that power peaks at kwRpm, and keeps falling to the redline. */
export function torqueAt(e: Engine, rpm: number): number {
  const r = Math.max(rpm, e.idle * 0.6, 1);
  const tPw = (e.kw * 1000) / ((e.kwRpm * Math.PI) / 30);   // torque at the power peak
  if (r <= e.nmFrom) {
    const k = Math.max(0, Math.min(1, (r - e.idle * 0.6) / Math.max(1, e.nmFrom - e.idle * 0.6)));
    return e.nm * (0.55 + 0.45 * Math.sin(k * Math.PI / 2));
  }
  if (r <= e.nmTo) return e.nm;
  if (r <= e.kwRpm) { const k = (r - e.nmTo) / Math.max(1, e.kwRpm - e.nmTo); return e.nm + (Math.min(e.nm, tPw) - e.nm) * k; }
  // past the power peak: torque drops faster, about 15 % of power gone by the redline
  const k = Math.min(1.2, (r - e.kwRpm) / Math.max(1, e.redline - e.kwRpm));
  return Math.min(e.nm, tPw) * (1 - 0.15 * k);
}

/** Wheel speed (m/s) at an engine speed in a gear. */
export const roadSpeed = (c: VehicleConfig, rpm: number, gear: number) =>
  ((rpm * Math.PI) / 30) * c.tyres.r / (c.box.ratios[gear - 1] * c.box.final);
export const engineRpmAt = (c: VehicleConfig, v: number, gear: number) =>
  (v / c.tyres.r) * c.box.ratios[gear - 1] * c.box.final * 30 / Math.PI;

/** driveline efficiency */
export const ETA = 0.88;
/** Effective mass factor in a gear: the engine, gearbox and wheels have to be spun up too (much more in low gears). */
export const massFactor = (c: VehicleConfig, gear: number) => {
  const r = gear > 0 ? c.box.ratios[gear - 1] * c.box.final : c.box.reverse * c.box.final;
  return 1.04 + 0.0025 * c.engine.inertia * r * r * (c.cls === 'bike' || c.cls === 'scooter' ? 0.25 : 1);
};

/** Top speed (m/s) and the gear it comes in: where full-throttle drive force meets drag + rolling resistance,
 *  or the rev limit, or the electronic limiter. */
export function topSpeed(c: VehicleConfig): { v: number; gear: number } {
  let best = { v: 0, gear: 1 };
  for (let g = 1; g <= c.box.ratios.length; g++) {
    const vMax = roadSpeed(c, c.engine.redline, g);
    let v = 0;
    for (let s = 1; s <= vMax; s += 0.25) {
      const rpm = engineRpmAt(c, s, g);
      const F = (torqueAt(c.engine, rpm) * POWER_MULT * c.box.ratios[g - 1] * c.box.final * ETA) / c.tyres.r;
      const R = 0.5 * RHO * c.cdA * s * s + CRR * c.kg * G;
      if (F < R) break;
      v = s;
    }
    if (v > best.v) best = { v, gear: g };
  }
  if (c.box.limit && best.v > c.box.limit) best.v = c.box.limit;
  return best;
}

/** Launch acceleration (m/s^2): first-gear peak torque at the wheels, capped by what the driven tyres can hold. */
export function launchAccel(c: VehicleConfig): number {
  const F = (c.engine.nm * POWER_MULT * c.box.ratios[0] * c.box.final * ETA * c.box.stall ** 0.5) / c.tyres.r;
  const share = c.drive === 'a' ? 1 : c.drive === 'f' ? c.front : 1 - c.front;
  return Math.min(F / c.kg, c.tyres.mu * G * share * 1.05);
}
