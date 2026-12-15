/* Turns what a browser sends into clean values. Anyone can post to a public address, so every field is checked,
   shortened and limited here before it goes near the database. */
import { COUNTS, type Counts, type Device, type EventRow } from './db';

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Raw) : {});
// control characters and text-direction overrides become spaces
const str = (v: unknown, n: number) => (typeof v === 'string' ? v.replace(/[\p{Cc}‪-‮⁦-⁩]/gu, ' ').trim().slice(0, n) : '');
const num = (v: unknown, max: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(0, Math.round(v))) : 0);
export const isId = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(v);

/** seconds per name; names become database field names, so no dots or dollars */
function seconds(v: unknown) {
  const out: Record<string, number> = {};
  for (const [k, n] of Object.entries(obj(v)).slice(0, 60)) {
    const key = str(k, 60).replace(/[.$]/g, ' ').trim(), s = num(n, 86400);
    if (key && key !== '__proto__' && s) out[key] = s;
  }
  return out;
}

export function parseUA(ua: string, touch: boolean) {
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad|iPod/.test(ua) ? 'iOS'
    : /Mac OS X/.test(ua) ? (touch ? 'iPadOS' : 'macOS') : /CrOS/.test(ua) ? 'ChromeOS' : /Linux/.test(ua) ? 'Linux' : 'Other';
  const pick: [string, RegExp][] = [['Edge', /Edg(?:A|iOS)?\/(\d+)/], ['Samsung Internet', /SamsungBrowser\/(\d+)/], ['Opera', /OPR\/(\d+)/],
    ['Firefox', /(?:Firefox|FxiOS)\/(\d+)/], ['Chrome', /(?:Chrome|CriOS)\/(\d+)/], ['Safari', /Version\/(\d+).*Safari/]];
  let browser = 'Other';
  for (const [n, re] of pick) { const m = re.exec(ua); if (m) { browser = `${n} ${m[1]}`; break; } }
  const type = /iPad|Tablet/.test(ua) || os === 'iPadOS' || (os === 'Android' && !/Mobile/.test(ua)) ? 'Tablet' : /Mobi|iPhone/.test(ua) ? 'Phone' : 'PC';
  return { os, browser, type };
}

export function clean(body: unknown, ua: string) {
  const b = obj(body), d = obj(b.dev), s = obj(b.s), n: Counts = {};
  for (const k of COUNTS) { const v = num(obj(s.n)[k], 100000); if (v) n[k] = v; }
  const device: Device = {
    ...parseUA(ua, d.touch === true), ua: str(ua, 300), model: str(d.model, 60), gpu: str(d.gpu, 160), accel: str(d.accel, 12), cores: num(d.cores, 512), mem: num(d.mem, 1024),
    screen: str(d.screen, 16), dpr: typeof d.dpr === 'number' && d.dpr > 0 && d.dpr < 20 ? Math.round(d.dpr * 100) / 100 : 1, lang: str(d.lang, 20), tz: str(d.tz, 50), net: str(d.net, 12),
  };
  const now = Date.now();
  const ev: EventRow[] = (Array.isArray(b.ev) ? b.ev.slice(0, 60) : []).map(obj).map((e) => ({
    t: new Date(now - num(e.ago, 3600_000)), k: str(e.k, 16), d: str(e.d, 160) })).filter((e) => e.k);
  return {
    pid: b.pid, sid: b.sid, name: str(b.name, 24), device, ev,
    s: { play: num(s.play, 86400), dist: num(s.dist, 5_000_000), top: num(s.top, 1000), fps: num(s.fps, 1000), fpsMin: num(s.fpsMin, 1000), load: num(s.load, 600_000),
      gfx: str(s.gfx, 12), ref: str(s.ref, 100), n, veh: seconds(s.veh), places: seconds(s.places) },
  };
}
