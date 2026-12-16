/* MongoDB (Atlas, free tier). Collections:
   players  one per player (the first random id of their browser; later ids of the same player are in `ids`): name, device, last place/IP, running totals
   sessions one per visit: IP, city, device, counts, seconds per vehicle and place, event log
   daily    visits by people who have not agreed to stats: a plain count per day, nothing about who
   hits     website visits: one row per day and IP code (see ipCode), so different IPs can be counted without keeping them
   counters player numbers;  rate  request limits (removed by itself) */
import { createHmac } from 'node:crypto';
import { MongoClient, type Db } from 'mongodb';

export const COUNTS = ['arrest', 'death', 'kill_ped', 'kill_cop', 'kill_vehicle', 'escape', 'crime', 'error', 'game'] as const;
export type CountKey = (typeof COUNTS)[number];
export type Counts = Partial<Record<CountKey, number>>;

export interface Device {
  type: string; os: string; browser: string; ua: string; model: string; gpu: string; accel: string; cores: number; mem: number;
  screen: string; dpr: number; lang: string; tz: string; net: string;
}
export interface Where { ip: string; city: string; region: string; country: string }
export interface Totals { play: number; dist: number; n: Counts }
export interface PlayerDoc extends Totals, Where {
  _id: string; num?: number; ids?: string[]; name: string; first: Date; last: Date; visits: number; top: number; device: Device;
}
export interface EventRow { t: Date; k: string; d: string }
export interface SessionDoc extends Totals, Where {
  _id: string; pid: string; start: Date; last: Date; top: number; fps: number; fpsMin: number; load: number; gfx: string; ref: string;
  device: Device; veh: Record<string, number>; places: Record<string, number>; ev: EventRow[];
}
export interface DailyDoc { _id: string; open?: number; no?: number }
export interface HitDoc { _id: string; day: string; h: string; n: number }
interface RateDoc { _id: string; n: number; until: Date }
interface CounterDoc { _id: string; n: number }

const g = globalThis as unknown as { __mongo?: Promise<Db> };

async function connect(): Promise<Db> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error('MONGODB_URI is not set');
  const client = new MongoClient(uri, { maxPoolSize: 5, maxIdleTimeMS: 60_000, serverSelectionTimeoutMS: 8000 });
  await client.connect();
  const db = client.db(process.env.STATS_DB || 'delhi_overdrive');
  await Promise.all([
    db.collection('sessions').createIndex({ pid: 1, start: -1 }),
    db.collection('sessions').createIndex({ start: -1 }),
    db.collection('players').createIndex({ last: -1 }),
    db.collection('players').createIndex({ ids: 1 }),
    db.collection('players').createIndex({ ip: 1, last: -1 }),
    db.collection('hits').createIndex({ h: 1 }),
    db.collection('hits').createIndex({ day: 1 }),
    db.collection('rate').createIndex({ until: 1 }, { expireAfterSeconds: 0 }),
  ]);
  return db;
}

export async function store() {
  g.__mongo ??= connect().catch((e) => { g.__mongo = undefined; throw e; });
  const db = await g.__mongo;
  return {
    players: db.collection<PlayerDoc>('players'),
    sessions: db.collection<SessionDoc>('sessions'),
    daily: db.collection<DailyDoc>('daily'),
    hits: db.collection<HitDoc>('hits'),
    counters: db.collection<CounterDoc>('counters'),
    rate: db.collection<RateDoc>('rate'),
  };
}

/** An IP as a code that is always the same for that IP but cannot be turned back without ADMIN_SECRET. Changing that
    secret makes every visitor look new in the website counts. */
export function ipCode(ip: string) {
  const key = process.env.ADMIN_SECRET;
  if (!key) throw new Error('ADMIN_SECRET is not set');
  return createHmac('sha256', key).update(`ip:${ip}`).digest('hex').slice(0, 32);
}

/** who this browser is. A browser id seen for the first time (storage was cleared, private window) belongs to the player
    last seen on the same IP with the same device, if there is one: they keep their number and totals. The IP alone is not
    enough, as a whole mobile network or home can share one. Not matched: someone playing right now, or another name. */
export async function playerId(pid: string, ip: string, d: Device, name: string): Promise<string> {
  const { players } = await store();
  const known = await players.findOne({ $or: [{ _id: pid }, { ids: pid }] }, { projection: { _id: 1 } });
  if (known || !ip) return known?._id ?? pid;
  const turned = d.screen.split('x').reverse().join('x');   // a phone held the other way
  const same = await players.findOneAndUpdate({
    ip, last: { $lt: new Date(Date.now() - 40_000) }, ...(name ? { name: { $in: ['', name] } } : {}),
    'device.type': d.type, 'device.os': d.os, 'device.model': d.model, 'device.gpu': d.gpu, 'device.cores': d.cores,
    'device.tz': d.tz, 'device.screen': { $in: [d.screen, turned] },
  }, { $addToSet: { ids: pid } }, { sort: { last: -1 }, projection: { _id: 1 } });
  return same?._id ?? pid;
}

/** true while `key` has been used at most `max` times in the current window */
export async function allow(key: string, max: number, seconds: number) {
  const { rate } = await store();
  const slot = Math.floor(Date.now() / (seconds * 1000));
  const r = await rate.findOneAndUpdate({ _id: `${key}:${slot}` },
    { $inc: { n: 1 }, $setOnInsert: { until: new Date((slot + 2) * seconds * 1000) } }, { upsert: true, returnDocument: 'after' });
  return (r?.n ?? 1) <= max;
}

/** who is asking: Vercel sets these headers itself, a visitor cannot fake them there */
export function where(h: Headers): Where {
  const dec = (s: string | null) => { try { return decodeURIComponent(s ?? '').slice(0, 80); } catch { return ''; } };
  return {
    ip: (h.get('x-real-ip') || h.get('x-forwarded-for')?.split(',')[0] || '').trim().slice(0, 45),
    city: dec(h.get('x-vercel-ip-city')), region: dec(h.get('x-vercel-ip-country-region')), country: dec(h.get('x-vercel-ip-country')),
  };
}

/** the date in India, YYYY-MM-DD */
export const dayIST = (d = new Date()) => new Date(d.getTime() + 5.5 * 3600_000).toISOString().slice(0, 10);
