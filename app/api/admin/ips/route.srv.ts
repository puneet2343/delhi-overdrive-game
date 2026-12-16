import { admin, json } from '@/server/auth';
import { ipCode, store } from '@/server/db';

interface Ip { _id: string; city: string; country: string; games: number; players: number; last: Date }

/** Every IP address of people who agreed, with its website visits and game visits. The others are only counted (`hidden`). */
export const GET = admin(async () => {
  const { sessions, hits } = await store();
  const [ips, counts] = await Promise.all([
    sessions.aggregate<Ip>([{ $match: { ip: { $ne: '' } } }, { $sort: { start: 1 } },
      { $group: { _id: '$ip', city: { $last: '$city' }, country: { $last: '$country' }, games: { $sum: 1 }, p: { $addToSet: '$pid' }, last: { $max: '$last' } } },
      { $project: { city: 1, country: 1, games: 1, last: 1, players: { $size: '$p' } } }]).toArray(),
    hits.aggregate<{ _id: string; n: number }>([{ $group: { _id: '$h', n: { $sum: '$n' } } }]).toArray(),
  ]);
  const left = new Map(counts.map((c) => [c._id, c.n]));
  const rows = ips.map((r) => { const h = ipCode(r._id), visits = left.get(h) ?? 0; left.delete(h); return { ...r, visits }; })
    .sort((a, b) => b.visits - a.visits || b.games - a.games || +b.last - +a.last);
  return json({ total: rows.length, rows: rows.slice(0, 500), hidden: { ips: left.size, visits: [...left.values()].reduce((a, v) => a + v, 0) } });
});
