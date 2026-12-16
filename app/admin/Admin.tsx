'use client';
/* The owner's admin: login, totals, a 30-day chart, every player, and one player's full history. */
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import type { CountKey, PlayerDoc, SessionDoc } from '@/server/db';
import './admin.css';

type Json<T> = T extends Date ? string : T extends (infer U)[] ? Json<U>[] : T extends object ? { [K in keyof T]: Json<T[K]> } : T;
type Player = Json<PlayerDoc>;
type Visit = Json<SessionDoc>;
interface Row { _id: string; n: number }
interface Day { d: string; players: number; visits: number; open: number; no: number; ips: number; hits: number }
interface Overview {
  siteIps: number; siteVisits: number; siteIpsToday: number; siteVisitsToday: number;
  total: number; online: number; newToday: number; visitsToday: number; play: number; visits: number; arrests: number; deaths: number;
  days: Day[]; vehicles: Row[]; places: Row[]; cities: Row[]; devices: Row[]; systems: Row[];
}
interface IpList { total: number; rows: { _id: string; city: string; country: string; visits: number; games: number; players: number; last: string }[]; hidden: { ips: number; visits: number } }
interface List { total: number; size: number; rows: Player[] }
interface Detail { player: Player; visits: Visit[]; ips: { _id: string; city: string; country: string; n: number; last: string }[]; vehicles: Row[]; places: Row[] }

class NeedLogin extends Error {}
async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const r = await fetch(`/api/admin/${path}`, { cache: 'no-store', ...init });
  const body = await r.json().catch(() => ({})) as T & { error?: string };
  if (r.status === 401 && path !== 'login') throw new NeedLogin();
  if (!r.ok) throw new Error(body.error && body.error !== 'server' ? body.error : 'Could not load. Try again.');
  return body;
}

const COUNT_LABEL: Record<CountKey, string> = {
  game: 'Games started', arrest: 'Arrests', death: 'Deaths', escape: 'Police escapes', crime: 'Crimes', kill_ped: 'People killed',
  kill_cop: 'Police killed', kill_vehicle: 'Vehicles destroyed', error: 'Errors',
};
const EVENT_LABEL: Record<string, string> = {
  game: 'Started', vehicle: 'Got into', arrest: 'Arrested', death: 'Died', escape: 'Escaped the police', crime: 'Crime', kill_ped: 'Killed a person',
  kill_cop: 'Killed a police officer', kill_vehicle: 'Destroyed a vehicle', error: 'Error',
};
const SORTS = { last: 'Last seen', first: 'Newest', play: 'Most play time', visits: 'Most visits', arrests: 'Most arrests', deaths: 'Most deaths' };

const n = (v?: number) => (v ?? 0).toLocaleString('en-IN');
const many = (v: number | undefined, one: string) => `${n(v)} ${one}${v === 1 ? '' : 's'}`;
function dur(s = 0) {
  if (s < 60) return `${Math.round(s)} s`;
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}
const when = (d: string) => new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
const clock = (d: string) => new Date(d).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', second: '2-digit' });
const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
const place = (p: { city: string; country: string }) => [p.city, p.country].filter(Boolean).join(', ') || 'Unknown';
const title = (p: Player) => p.name || `Player ${p.num ?? ''}`;
const online = (p: Player) => Date.now() - new Date(p.last).getTime() < 75_000;

export default function Admin() {
  const [state, setState] = useState<'check' | 'login' | 'in'>('check');
  const [ov, setOv] = useState<Overview | null>(null);
  const [err, setErr] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const toLogin = useCallback(() => { setState('login'); setOv(null); setOpen(null); setErr(''); }, []);
  const fail = useCallback((e: unknown) => { if (e instanceof NeedLogin) toLogin(); else setErr((e as Error).message); }, [toLogin]);
  const refresh = () => setTick((v) => v + 1);

  useEffect(() => {
    if (state === 'login') return;
    let live = true;
    api<Overview>('overview').then((o) => { if (live) { setOv(o); setErr(''); } }).catch((e) => { if (live) fail(e); });
    return () => { live = false; };
  }, [state, tick, fail]);
  useEffect(() => {   // fresh numbers every 30 s while you are looking
    const t = setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, 30_000);
    return () => clearInterval(t);
  }, []);

  if (state === 'login') return <Login onIn={() => setState('in')} />;
  return (
    <div className="adm">
      <header className="a-head">
        <h1>Delhi Overdrive <span>Admin</span></h1>
        {ov && (
          <div className="a-actions">
            <a className="a-btn" href="/api/admin/export">Download CSV</a>
            <button className="a-btn" onClick={() => { void api('logout', { method: 'POST' }).then(toLogin, fail); }}>Log out</button>
          </div>
        )}
      </header>
      {err && <p className="a-err" role="alert">{err} <button className="a-link" onClick={refresh}>Retry</button></p>}
      {!ov && !err && <p className="a-dim">Loading…</p>}
      {open && <PlayerView id={open} tick={tick} onBack={() => setOpen(null)} fail={fail} onGone={() => { setOpen(null); refresh(); }} />}
      {ov && <div hidden={!!open}><Home ov={ov} tick={tick} fail={fail} onOpen={(id) => { setOpen(id); document.querySelector('.adm')?.scrollTo(0, 0); }} /></div>}
    </div>
  );
}

function Login({ onIn }: { onIn: () => void }) {
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <div className="adm a-center">
      <form className="a-login" onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        setBusy(true); setErr('');
        api('login', { method: 'POST', body: JSON.stringify({ user: f.get('user'), pass: f.get('pass') }) }).then(onIn, (x: Error) => { setErr(x.message); setBusy(false); });
      }}>
        <h1>Delhi Overdrive <span>Admin</span></h1>
        <label>User name<input name="user" autoComplete="username" autoCapitalize="none" required autoFocus /></label>
        <label>Password<input name="pass" type="password" autoComplete="current-password" required /></label>
        {err && <p className="a-err" role="alert">{err}</p>}
        <button className="a-btn main" disabled={busy}>{busy ? 'Checking…' : 'Log in'}</button>
      </form>
    </div>
  );
}

const Tile = ({ label, children }: { label: string; children: ReactNode }) => <div className="a-tile"><div>{label}</div><b>{children}</b></div>;

function Home({ ov, tick, fail, onOpen }: { ov: Overview; tick: number; fail: (e: unknown) => void; onOpen: (id: string) => void }) {
  return (
    <>
      <section className="a-tiles" id="site">
        <Tile label="Unique IPs">{n(ov.siteIps)}</Tile>
        <Tile label="Site visits">{n(ov.siteVisits)}</Tile>
        <Tile label="Unique IPs today">{n(ov.siteIpsToday)}</Tile>
        <Tile label="Site visits today">{n(ov.siteVisitsToday)}</Tile>
      </section>
      <section className="a-tiles">
        <Tile label="Players">{n(ov.total)}</Tile>
        <Tile label="Online now">{n(ov.online)}</Tile>
        <Tile label="New today">{n(ov.newToday)}</Tile>
        <Tile label="Game visits today">{n(ov.visitsToday)}</Tile>
        <Tile label="Total play time">{dur(ov.play)}</Tile>
        <Tile label="Average per visit">{dur(ov.visits ? ov.play / ov.visits : 0)}</Tile>
        <Tile label="Arrests">{n(ov.arrests)}</Tile>
        <Tile label="Deaths">{n(ov.deaths)}</Tile>
      </section>
      <Chart days={ov.days} />
      <Players tick={tick} fail={fail} onOpen={onOpen} />
      <Ips tick={tick} fail={fail} />
      <section className="a-grid">
        <Bars title="Vehicles, time inside, last 30 days" rows={ov.vehicles} fmt={dur} />
        <Bars title="Places, time spent, last 30 days" rows={ov.places} fmt={dur} />
        <Bars title="Players by city" rows={ov.cities} fmt={n} />
        <Bars title="Players by device" rows={ov.devices} fmt={n} />
        <Bars title="Players by system" rows={ov.systems} fmt={n} />
      </section>
    </>
  );
}

const STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000];

function Chart({ days }: { days: Day[] }) {
  const [at, setAt] = useState<number | null>(null);
  const peak = Math.max(...days.map((d) => d.players)), step = STEPS.find((s) => s * 4 >= peak) ?? Math.ceil(peak / 4);
  const cur = at === null ? null : days[at];
  const open = days.reduce((a, d) => a + d.open, 0);
  return (
    <section className="a-card">
      <h2>Players per day, last 30 days</h2>
      <div className="a-chart" onPointerLeave={() => setAt(null)}>
        {[4, 3, 2, 1, 0].map((i) => <div key={i} className="a-tick" style={{ bottom: `${i * 25}%` }}><span>{n(i * step)}</span></div>)}
        <div className="a-cols">
          {days.map((d, i) => (
            <div key={d.d} className={`a-col${at === i ? ' on' : ''}`} tabIndex={0} role="img" aria-label={`${day(d.d)}: ${many(d.players, 'player')}, ${many(d.visits, 'visit')}`}
              onPointerEnter={() => setAt(i)} onFocus={() => setAt(i)} onBlur={() => setAt(null)}>
              <i style={{ height: `${(d.players / (step * 4)) * 100}%` }} />
              {i % 7 === 1 && <small>{day(d.d)}</small>}
            </div>
          ))}
        </div>
        {cur && at !== null && (
          <div className="a-tip" style={at < 15 ? { left: `calc(${((at + 1) / 30) * 100}% + 8px)` } : { right: `calc(${((30 - at) / 30) * 100}% + 8px)` }}>
            <b>{day(cur.d)}</b><span>{many(cur.players, 'player')}</span><span>{many(cur.visits, 'game visit')}</span><span>{many(cur.ips, 'unique IP')} on the website</span>
          </div>
        )}
      </div>
      <p className="a-dim">Everyone must press “Let’s start” before playing, with or without a name. In these 30 days the menu was opened {many(open, 'time')} by people who had not agreed yet (some of them then did).</p>
      <details><summary>Show as a table</summary>
        <div className="a-scroll"><table>
          <thead><tr><th>Day</th><th className="r">Unique IPs</th><th className="r">Website visits</th><th className="r">Players</th><th className="r">Game visits</th><th className="r">Menu opened, not agreed yet</th></tr></thead>
          <tbody>{[...days].reverse().map((d) => <tr key={d.d}><td>{day(d.d)}</td><td className="r">{n(d.ips)}</td><td className="r">{n(d.hits)}</td><td className="r">{n(d.players)}</td><td className="r">{n(d.visits)}</td><td className="r">{n(d.open)}</td></tr>)}</tbody>
        </table></div>
      </details>
    </section>
  );
}

function Bars({ title: t, rows, fmt }: { title: string; rows: Row[]; fmt: (v: number) => string }) {
  const max = Math.max(1, ...rows.map((r) => r.n));
  return (
    <section className="a-card">
      <h2>{t}</h2>
      {!rows.length && <p className="a-dim">Nothing yet.</p>}
      {rows.map((r) => <div className="a-bar" key={r._id || '-'}><span title={r._id}>{r._id || 'Unknown'}</span><div><i style={{ width: `${(r.n / max) * 100}%` }} /></div><b>{fmt(r.n)}</b></div>)}
    </section>
  );
}

function Players({ tick, fail, onOpen }: { tick: number; fail: (e: unknown) => void; onOpen: (id: string) => void }) {
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<keyof typeof SORTS>('last');
  const [page, setPage] = useState(0);
  const [data, setData] = useState<List | null>(null);
  useEffect(() => { const t = setTimeout(() => { setQ(typed); setPage(0); }, 300); return () => clearTimeout(t); }, [typed]);
  useEffect(() => {
    let live = true;
    api<List>(`players?${new URLSearchParams({ q, sort, page: String(page) })}`).then((d) => { if (live) setData(d); }).catch((e) => { if (live) fail(e); });
    return () => { live = false; };
  }, [q, sort, page, tick, fail]);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.size)) : 1;
  return (
    <section className="a-card">
      <div className="a-bar-top">
        <h2>{q ? 'Players found' : 'All players'}{data ? ` (${n(data.total)})` : ''}</h2>
        <input type="search" aria-label="Search players" placeholder="Name, number, city, IP, device" value={typed} onChange={(e) => setTyped(e.target.value)} />
        <select aria-label="Sort players" value={sort} onChange={(e) => { setSort(e.target.value as keyof typeof SORTS); setPage(0); }}>
          {Object.entries(SORTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </div>
      <div className="a-scroll"><table className="a-rows">
        <thead><tr><th>Player</th><th>Last seen</th><th className="r">Visits</th><th className="r">Play time</th><th className="r">Arrests</th><th className="r">Deaths</th><th>Place</th><th>IP address</th><th>Device</th><th>First seen</th></tr></thead>
        <tbody>{data?.rows.map((p) => (
          <tr key={p._id} onClick={() => onOpen(p._id)}>
            <td><button className="a-link" onClick={(e) => { e.stopPropagation(); onOpen(p._id); }}>{title(p)}</button>{p.name && <small> #{p.num}</small>}</td>
            <td>{online(p) ? <span className="a-on">Online now</span> : when(p.last)}</td>
            <td className="r">{n(p.visits)}</td><td className="r">{dur(p.play)}</td><td className="r">{n(p.n?.arrest)}</td><td className="r">{n(p.n?.death)}</td>
            <td>{place(p)}</td><td>{p.ip}</td><td>{p.device.model || p.device.type} · {p.device.os} · {p.device.browser}</td><td>{when(p.first)}</td>
          </tr>))}</tbody>
      </table></div>
      {data && !data.rows.length && <p className="a-dim a-empty">{q ? 'No player matches this search.' : 'No players yet. They appear here after pressing “Let’s start” in the game menu.'}</p>}
      {pages > 1 && (
        <div className="a-pages">
          <button className="a-btn" disabled={!page} onClick={() => setPage(page - 1)}>Previous</button>
          <span>Page {page + 1} of {pages}</span>
          <button className="a-btn" disabled={page + 1 >= pages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
    </section>
  );
}

/** every IP address once, with how often it came; people who did not press Yes are a number only */
function Ips({ tick, fail }: { tick: number; fail: (e: unknown) => void }) {
  const [d, setD] = useState<IpList | null>(null);
  useEffect(() => {
    let live = true;
    api<IpList>('ips').then((x) => { if (live) setD(x); }).catch((e) => { if (live) fail(e); });
    return () => { live = false; };
  }, [tick, fail]);
  return (
    <section className="a-card" id="ips">
      <h2>IP addresses{d ? ` (${n(d.total)})` : ''}</h2>
      {!!d?.rows.length && <div className="a-scroll"><table>
        <thead><tr><th>IP address</th><th>Place</th><th className="r">Website visits</th><th className="r">Game visits</th><th className="r">Players</th><th>Last seen</th></tr></thead>
        <tbody>{d.rows.map((r) => <tr key={r._id}><td>{r._id}</td><td>{place(r)}</td><td className="r">{n(r.visits)}</td><td className="r">{n(r.games)}</td><td className="r">{n(r.players)}</td><td>{when(r.last)}</td></tr>)}</tbody>
      </table></div>}
      {d && d.total > d.rows.length && <p className="a-dim a-empty">Showing the {n(d.rows.length)} with the most visits.</p>}
      {d && <p className="a-dim a-empty">{d.hidden.ips ? `Also ${many(d.hidden.ips, 'IP')} with ${many(d.hidden.visits, 'website visit')} from people who have not pressed “Let’s start”: counted, address not kept.` : d.rows.length ? 'Everyone who visited has pressed “Let’s start”.' : 'No visitors yet.'} Website visits are counted from 16 Dec 2026, once per browser tab.</p>}
    </section>
  );
}

const Facts = ({ rows }: { rows: [string, ReactNode][] }) => <dl className="a-facts">{rows.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v || '–'}</dd></div>)}</dl>;
const listed = (o?: Record<string, number>) => Object.entries(o ?? {}).sort((a, b) => b[1] - a[1]).map(([k, s]) => `${k} ${dur(s)}`).join(', ');

function VisitRow({ v }: { v: Visit }) {
  return (
    <details className="a-visit">
      <summary><b>{when(v.start)}</b> · played {dur(v.play)} · {place(v)} · {many(v.n?.arrest, 'arrest')}, {many(v.n?.death, 'death')}{v.n?.error ? `, ${many(v.n.error, 'error')}` : ''}</summary>
      <Facts rows={[
        ['Last activity', when(v.last)], ['IP address', v.ip], ['Came from', v.ref || 'Direct'], ['Device', `${v.device.type} · ${v.device.os} · ${v.device.browser}`],
        ['Graphics', v.gfx], ['FPS', v.play ? `${v.fps} average, ${v.fpsMin} lowest` : ''], ['Loading time', v.load ? `${(v.load / 1000).toFixed(1)} s` : ''],
        ['Distance', `${(v.dist / 1000).toFixed(1)} km`], ['Top speed', `${v.top} km/h`], ['Vehicles', listed(v.veh)], ['Places', listed(v.places)],
      ]} />
      {!!v.ev?.length && <ol className="a-log">{v.ev.map((e, i) => <li key={i} className={e.k === 'error' ? 'bad' : ''}><time>{clock(e.t)}</time>{EVENT_LABEL[e.k] ?? e.k}{e.d && `: ${e.d}`}</li>)}</ol>}
    </details>
  );
}

function PlayerView({ id, tick, onBack, fail, onGone }: { id: string; tick: number; onBack: () => void; fail: (e: unknown) => void; onGone: () => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [sure, setSure] = useState(false);
  useEffect(() => {
    let live = true;
    api<Detail>(`players/${id}`).then((x) => { if (live) setD(x); }).catch((e) => { if (live) fail(e); });
    return () => { live = false; };
  }, [id, tick, fail]);
  const p = d?.player;
  return (
    <>
      <div className="a-bar-top"><button className="a-btn" onClick={onBack}>← All players</button></div>
      {!d || !p ? <p className="a-dim">Loading…</p> : (
        <>
          <h2 className="a-name">{title(p)} {p.name && <small>#{p.num}</small>} {online(p) && <span className="a-on">Online now</span>}</h2>
          <section className="a-tiles">
            <Tile label="Play time">{dur(p.play)}</Tile><Tile label="Visits">{n(p.visits)}</Tile>
            <Tile label="Distance">{(p.dist / 1000).toFixed(1)} km</Tile><Tile label="Top speed">{n(p.top)} km/h</Tile>
            {(Object.keys(COUNT_LABEL) as CountKey[]).map((k) => <Tile key={k} label={COUNT_LABEL[k]}>{n(p.n?.[k])}</Tile>)}
          </section>
          <section className="a-grid">
            <section className="a-card"><h2>Who and where</h2><Facts rows={[
              ['First seen', when(p.first)], ['Last seen', when(p.last)], ['City', p.city], ['Region', p.region], ['Country', p.country], ['IP address', p.ip],
              ['Language', p.device.lang], ['Time zone', p.device.tz]]} /></section>
            <section className="a-card"><h2>Device</h2><Facts rows={[
              ['Type', [p.device.type, p.device.model].filter(Boolean).join(', ')], ['System', p.device.os], ['Browser', p.device.browser], ['Graphics card', p.device.gpu],
              ['3D drawing', p.device.accel], ['CPU threads', n(p.device.cores)], ['Memory', p.device.mem ? `${p.device.mem} GB, as the browser reports it` : ''],
              ['Screen', `${p.device.screen} at ${p.device.dpr}x`], ['Network', p.device.net], ['User agent', p.device.ua]]} /></section>
            <Bars title="Vehicles, time inside" rows={d.vehicles} fmt={dur} />
            <Bars title="Places, time spent" rows={d.places} fmt={dur} />
          </section>
          <section className="a-card"><h2>IP addresses used</h2>
            <div className="a-scroll"><table><thead><tr><th>IP address</th><th>Place</th><th className="r">Visits</th><th>Last used</th></tr></thead>
              <tbody>{d.ips.map((i) => <tr key={i._id}><td>{i._id || '–'}</td><td>{place(i)}</td><td className="r">{n(i.n)}</td><td>{when(i.last)}</td></tr>)}</tbody></table></div>
          </section>
          <section className="a-card"><h2>Visits{p.visits > d.visits.length ? ` (latest ${d.visits.length} of ${n(p.visits)})` : ''}</h2>{d.visits.map((v) => <VisitRow key={v._id} v={v} />)}</section>
          <section className="a-danger">
            {!sure ? <button className="a-btn" onClick={() => setSure(true)}>Delete this player’s data</button> : (
              <>
                <span>Delete everything about {title(p)}? This cannot be undone.</span>
                <button className="a-btn bad" onClick={() => { api(`players/${id}`, { method: 'DELETE' }).then(onGone, fail); }}>Delete</button>
                <button className="a-btn" onClick={() => setSure(false)}>Cancel</button>
              </>
            )}
          </section>
        </>
      )}
    </>
  );
}
