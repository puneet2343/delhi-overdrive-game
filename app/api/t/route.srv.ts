/* Player stats from the game. Only browsers whose player agreed send anything about themselves; the others add one to
   a plain daily count. Each post carries the visit's totals so far, so a lost or repeated post does no harm. */
import { COUNTS, allow, dayIST, ipCode, playerId, store, where } from '@/server/db';
import { clean, isId } from '@/server/ingest';

const done = (status = 204) => new Response(null, { status });

/** a real browser on the game's own page: not another site, not a script, not a search engine or test browser */
function fromGame(h: Headers) {
  const site = h.get('sec-fetch-site'), origin = h.get('origin') ?? '';
  if (site ? site !== 'same-origin' : !URL.canParse(origin) || new URL(origin).host !== h.get('host')) return false;
  const ua = h.get('user-agent') ?? '';
  return /Mozilla\/5\.0/.test(ua) && (process.env.STATS_DB === 'delhi_overdrive_test' || !/bot|crawl|spider|headless|lighthouse|slurp|preview/i.test(ua));
}

export async function POST(req: Request) {
  if (!fromGame(req.headers)) return done(403);
  try {
    const text = await req.text();
    if (text.length > 24_000) return done(413);
    let body: Record<string, unknown> | null;
    try { body = JSON.parse(text); } catch { return done(400); }
    if (!body || typeof body !== 'object') return done(400);
    const at = where(req.headers), db = await store();
    if (!(await allow(`t:${at.ip}`, 120, 60))) return done(429);

    if (body.hit === true) {
      const day = dayIST(), h = ipCode(at.ip);
      await db.hits.updateOne({ _id: `${day}:${h}` }, { $inc: { n: 1 }, $setOnInsert: { day, h } }, { upsert: true });
      return done();
    }
    if (body.anon === 'open' || body.anon === 'no') {
      await db.daily.updateOne({ _id: dayIST() }, { $inc: { [body.anon]: 1 } }, { upsert: true });
      return done();
    }
    if (body.forget === true) {   // the player took their agreement back: remove everything about them
      if (!isId(body.pid)) return done(400);
      const id = (await db.players.findOne({ $or: [{ _id: body.pid }, { ids: body.pid }] }, { projection: { _id: 1 } }))?._id ?? body.pid;
      await Promise.all([db.sessions.deleteMany({ pid: id }), db.players.deleteOne({ _id: id })]);
      return done();
    }

    const c = clean(body, req.headers.get('user-agent') ?? '');
    if (!isId(c.pid) || !isId(c.sid)) return done(400);
    const now = new Date(), { sid, device, s } = c, pid = await playerId(c.pid, at.ip, device, c.name);
    const old = await db.sessions.findOneAndUpdate({ _id: sid, pid },
      { $set: { ...s, ...at, device, last: now }, $setOnInsert: { start: now }, $push: { ev: { $each: c.ev, $slice: -300 } } },
      { upsert: true, returnDocument: 'before' });
    // the player's totals move by what changed since this visit's last post
    const inc: Record<string, number> = { play: s.play - (old?.play ?? 0), dist: s.dist - (old?.dist ?? 0), visits: old ? 0 : 1 };
    for (const k of COUNTS) { const d = (s.n[k] ?? 0) - (old?.n?.[k] ?? 0); if (d) inc[`n.${k}`] = d; }
    const r = await db.players.updateOne({ _id: pid },
      { $set: { ...at, device, last: now, ...(c.name || pid === c.pid ? { name: c.name } : {}) }, $setOnInsert: { first: now }, $inc: inc, $max: { top: s.top } }, { upsert: true });
    if (r.upsertedCount) {
      const next = await db.counters.findOneAndUpdate({ _id: 'player' }, { $inc: { n: 1 } }, { upsert: true, returnDocument: 'after' });
      await db.players.updateOne({ _id: pid }, { $set: { num: 1000 + (next?.n ?? 0) } });
    }
    return done();
  } catch (e) { console.error('stats', e); return done(500); }
}
