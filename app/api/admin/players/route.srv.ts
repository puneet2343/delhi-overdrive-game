import type { Filter } from 'mongodb';
import { admin, json } from '@/server/auth';
import { store, type PlayerDoc } from '@/server/db';

const SORTS = new Map([['last', 'last'], ['first', 'first'], ['play', 'play'], ['visits', 'visits'], ['arrests', 'n.arrest'], ['deaths', 'n.death']]);
const FIELDS = ['name', 'city', 'country', 'ip', 'device.gpu', 'device.os', 'device.browser', 'device.model', 'device.type'];
const SIZE = 50;

export const GET = admin(async (req) => {
  const q = new URL(req.url).searchParams, text = (q.get('q') ?? '').trim().slice(0, 60);
  const page = Math.min(10000, Math.max(0, Math.floor(Number(q.get('page'))) || 0));
  let f: Filter<PlayerDoc> = {};
  if (text) {
    const re = { $regex: text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    const id = /^(?:player\s*)?#?(\d{1,9})$/i.exec(text);
    f = { $or: [...FIELDS.map((k) => ({ [k]: re })), ...(id ? [{ num: Number(id[1]) }] : [])] } as Filter<PlayerDoc>;
  }
  const { players } = await store();
  const [total, rows] = await Promise.all([players.countDocuments(f),
    players.find(f).sort({ [SORTS.get(q.get('sort') ?? '') ?? 'last']: -1, _id: 1 }).skip(page * SIZE).limit(SIZE).toArray()]);
  return json({ total, size: SIZE, rows });
});
