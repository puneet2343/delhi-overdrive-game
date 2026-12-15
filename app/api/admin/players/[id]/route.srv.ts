import { admin, json } from '@/server/auth';
import { store } from '@/server/db';
import { isId } from '@/server/ingest';

type Ctx = { params: Promise<{ id: string }> };

export const GET = admin<Ctx>(async (_req, ctx) => {
  const { id } = await ctx.params;
  if (!isId(id)) return json({ error: 'Player not found.' }, 404);
  const { players, sessions } = await store();
  const sum = (field: string) => sessions.aggregate<{ _id: string; n: number }>([{ $match: { pid: id } }, { $project: { kv: { $objectToArray: `$${field}` } } }, { $unwind: '$kv' },
    { $group: { _id: '$kv.k', n: { $sum: '$kv.v' } } }, { $sort: { n: -1 } }, { $limit: 30 }]).toArray();
  const [player, visits, ips, vehicles, places] = await Promise.all([
    players.findOne({ _id: id }),
    sessions.find({ pid: id }).sort({ start: -1 }).limit(60).toArray(),
    sessions.aggregate([{ $match: { pid: id } }, { $sort: { start: 1 } },
      { $group: { _id: '$ip', city: { $last: '$city' }, country: { $last: '$country' }, n: { $sum: 1 }, last: { $max: '$last' } } }, { $sort: { last: -1 } }, { $limit: 50 }]).toArray(),
    sum('veh'), sum('places'),
  ]);
  return player ? json({ player, visits, ips, vehicles, places }) : json({ error: 'Player not found.' }, 404);
});

export const DELETE = admin<Ctx>(async (_req, ctx) => {
  const { id } = await ctx.params;
  if (!isId(id)) return json({ error: 'Player not found.' }, 404);
  const { players, sessions } = await store();
  await sessions.deleteMany({ pid: id });
  await players.deleteOne({ _id: id });
  return json({ ok: true });
});
