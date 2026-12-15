import { admin } from '@/server/auth';
import { COUNTS, dayIST, store } from '@/server/db';

/** one CSV cell; text starting with = + - @ would run as a formula in Excel, so it gets a ' in front */
const cell = (v: unknown) => {
  let s = v instanceof Date ? v.toISOString() : String(v ?? '');
  if (typeof v === 'string' && /^[=+\-@]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
};

export const GET = admin(async () => {
  const { players } = await store();
  const lines = [['player', 'name', 'first_seen', 'last_seen', 'visits', 'play_seconds', 'distance_m', 'top_kmh', ...COUNTS, 'ip', 'city', 'region', 'country',
    'device', 'model', 'os', 'browser', 'gpu', 'cores', 'memory_gb', 'screen', 'language', 'timezone', 'network'].join(',')];
  for await (const p of players.find().sort({ last: -1 })) {
    const d = p.device;
    lines.push([p.num, p.name, p.first, p.last, p.visits, p.play, p.dist, p.top, ...COUNTS.map((k) => p.n?.[k] ?? 0), p.ip, p.city, p.region, p.country,
      d.type, d.model, d.os, d.browser, d.gpu, d.cores, d.mem, d.screen, d.lang, d.tz, d.net].map(cell).join(','));
  }
  // the mark at the start makes Excel read Hindi names correctly
  return new Response('﻿' + lines.join('\r\n'), { headers: { 'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store',
    'content-disposition': `attachment; filename="delhi-overdrive-players-${dayIST()}.csv"` } });
});
