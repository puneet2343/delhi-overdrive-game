import { admin, json } from '@/server/auth';
import { dayIST, store } from '@/server/db';

const DAY = 86400_000;
interface Row { _id: string; n: number }
interface Site { _id: string; ips: number; n: number }

export const GET = admin(async () => {
  const { players, sessions, daily, hits } = await store();
  const now = Date.now(), first = dayIST(new Date(now - 29 * DAY));
  const from = new Date(`${first}T00:00:00+05:30`), today = new Date(`${dayIST()}T00:00:00+05:30`);
  const since = { $match: { start: { $gte: from } } };
  const top = (field: string) => sessions.aggregate<Row>([since, { $project: { kv: { $objectToArray: `$${field}` } } }, { $unwind: '$kv' },
    { $group: { _id: '$kv.k', n: { $sum: '$kv.v' } } }, { $sort: { n: -1 } }, { $limit: 10 }]).toArray();
  const by = (field: string) => players.aggregate<Row>([{ $group: { _id: field, n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 10 }]).toArray();
  const [total, online, newToday, visitsToday, sum, days, anon, vehicles, places, cities, devices, systems, siteAll, siteDays] = await Promise.all([
    players.countDocuments(),
    players.countDocuments({ last: { $gte: new Date(now - 75_000) } }),
    players.countDocuments({ first: { $gte: today } }),
    sessions.countDocuments({ start: { $gte: today } }),
    players.aggregate<{ play: number; visits: number; arrests: number; deaths: number }>([{ $group: { _id: null, play: { $sum: '$play' }, visits: { $sum: '$visits' }, arrests: { $sum: '$n.arrest' }, deaths: { $sum: '$n.death' } } }]).next(),
    sessions.aggregate<{ _id: string; visits: number; people: number }>([since,
      { $group: { _id: { d: { $dateToString: { date: '$start', format: '%Y-%m-%d', timezone: '+05:30' } }, p: '$pid' }, v: { $sum: 1 } } },
      { $group: { _id: '$_id.d', visits: { $sum: '$v' }, people: { $sum: 1 } } }]).toArray(),
    daily.find({ _id: { $gte: first } }).toArray(),
    top('veh'), top('places'), by('$city'), by('$device.type'), by('$device.os'),
    hits.aggregate<Site>([{ $group: { _id: '$h', n: { $sum: '$n' } } }, { $group: { _id: null, ips: { $sum: 1 }, n: { $sum: '$n' } } }]).next(),
    hits.aggregate<Site>([{ $match: { day: { $gte: first } } }, { $group: { _id: '$day', ips: { $sum: 1 }, n: { $sum: '$n' } } }]).toArray(),
  ]);
  const D = new Map(days.map((d) => [d._id, d])), A = new Map(anon.map((d) => [d._id, d])), H = new Map(siteDays.map((d) => [d._id, d])), now1 = H.get(dayIST());
  return json({
    siteIps: siteAll?.ips ?? 0, siteVisits: siteAll?.n ?? 0, siteIpsToday: now1?.ips ?? 0, siteVisitsToday: now1?.n ?? 0,
    total, online, newToday, visitsToday, play: sum?.play ?? 0, visits: sum?.visits ?? 0, arrests: sum?.arrests ?? 0, deaths: sum?.deaths ?? 0,
    days: Array.from({ length: 30 }, (_, i) => {
      const d = dayIST(new Date(now - (29 - i) * DAY));
      return { d, players: D.get(d)?.people ?? 0, visits: D.get(d)?.visits ?? 0, open: A.get(d)?.open ?? 0, no: A.get(d)?.no ?? 0, ips: H.get(d)?.ips ?? 0, hits: H.get(d)?.n ?? 0 };
    }),
    vehicles, places, cities, devices, systems,
  });
});
