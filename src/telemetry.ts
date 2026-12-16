/* Player stats for the owner's admin page. Before a player agrees on the menu card (app/ui/player.tsx), only plain counts
   are sent (a visit, the menu opened). Then, every 30 s while the page is visible and once when it is left, the totals of this visit go
   to /api/t: play time, vehicles, places, arrests, errors, device. Off in static builds and in automated tests
   (add ?track=1 to test it). */
import type { Game } from './game/game';
import type { Capabilities } from './game/capability';
import { onStat } from './game/stats';

const KEY = 'delhi-overdrive.player.v1', VISIT = 'delhi-overdrive.visit.v1', HIT = 'delhi-overdrive.hit.v1';
export interface Profile { ok: boolean; id: string; name: string }

export const statsOn = () => process.env.NEXT_PUBLIC_STATS === '1' && (!navigator.webdriver || /[?&]track=1\b/.test(location.search));

export function loadProfile(): Profile | null {
  try { const p = JSON.parse(localStorage.getItem(KEY) ?? 'null'); return p && typeof p.ok === 'boolean' ? p : null; } catch { return null; }
}
function saveProfile(p: Profile) { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* storage off */ } return p; }

const post = (body: unknown) => fetch('/api/t', { method: 'POST', body: JSON.stringify(body), keepalive: true }).then((r) => r.ok).catch(() => false);

/** one anonymous tick: the menu was reached by someone who has not agreed */
export const countAnon = (kind: 'open') => { if (statsOn()) void post({ anon: kind }); };

/** one website visit per browser tab, on any page: a plain count, nothing about who */
export function countHit() {
  if (!statsOn()) return;
  try { if (sessionStorage.getItem(HIT)) return; sessionStorage.setItem(HIT, '1'); } catch { /* storage off */ }
  void post({ hit: true });
}

interface Ev { at: number; k: string; d: string }

class Tracker {
  loadMs = 0;
  private sid = crypto.randomUUID();
  private n: Record<string, number> = {};
  private veh: Record<string, number> = {};
  private places: Record<string, number> = {};
  private ev: Ev[] = [];
  private play = 0; private dist = 0; private top = 0; private fpsSum = 0; private fpsMin = 0;
  private vehicle = ''; private model = '';
  private timers: ReturnType<typeof setInterval>[] = [];
  private busy = false;

  constructor(public profile: Profile, private cap: Capabilities, private game: () => Game | null) {
    this.resume();
    onStat((k, d) => this.event(k, d));
    this.timers.push(setInterval(() => this.tick(), 1000), setInterval(() => { if (document.visibilityState === 'visible') void this.send(); }, 30_000));
    document.addEventListener('visibilitychange', this.onHide);
    window.addEventListener('pagehide', this.onHide);
    window.addEventListener('error', this.onError);
    window.addEventListener('unhandledrejection', this.onReject);
    void this.start();
  }
  /** a refresh of the page carries the same visit on (so it is not counted twice), unless it was over 30 minutes ago */
  private resume() {
    try {
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
      const v = JSON.parse(sessionStorage.getItem(VISIT) ?? 'null');
      if (nav?.type !== 'reload' || !v || v.pid !== this.profile.id || Date.now() - v.at > 1800_000) return;
      Object.assign(this, { sid: v.sid, n: v.n, veh: v.veh, places: v.places, play: v.play, dist: v.dist, top: v.top, fpsSum: v.fpsSum, fpsMin: v.fpsMin });
    } catch { /* storage off: a new visit */ }
  }
  private keep() {
    const { sid, n, veh, places, play, dist, top, fpsSum, fpsMin } = this;
    try { sessionStorage.setItem(VISIT, JSON.stringify({ pid: this.profile.id, at: Date.now(), sid, n, veh, places, play, dist, top, fpsSum, fpsMin })); } catch { /* storage off */ }
  }
  private async start() {
    const uad = (navigator as unknown as { userAgentData?: { getHighEntropyValues(h: string[]): Promise<{ model?: string }> } }).userAgentData;
    try { this.model = (await uad?.getHighEntropyValues(['model']))?.model ?? ''; } catch { /* not allowed */ }
    if (this.timers.length) await this.send();
  }
  stop() {
    this.timers.forEach(clearInterval); this.timers = []; onStat(null);
    document.removeEventListener('visibilitychange', this.onHide);
    window.removeEventListener('pagehide', this.onHide);
    window.removeEventListener('error', this.onError);
    window.removeEventListener('unhandledrejection', this.onReject);
  }
  private onHide = (e: Event) => { if (e.type === 'pagehide' || document.visibilityState === 'hidden') this.beacon(); };
  private onError = (e: ErrorEvent) => this.event('error', e.message || 'error');
  private onReject = (e: PromiseRejectionEvent) => this.event('error', String((e.reason as Error)?.message ?? e.reason));

  event(k: string, d: string) {
    if (k !== 'vehicle') this.n[k] = (this.n[k] ?? 0) + 1;
    if (this.ev.length < 60) this.ev.push({ at: Date.now(), k, d: d.slice(0, 160) });
  }
  /** once a second while playing */
  private tick() {
    const g = this.game();
    if (!g?.running || g.paused || document.visibilityState !== 'visible') return;
    this.play++;
    this.fpsSum += g.fps;
    if (this.play > 5) this.fpsMin = this.fpsMin ? Math.min(this.fpsMin, g.fps) : g.fps;
    const v = g.player.vehicle, name = v ? v.name : '', mps = Math.abs(v ? v.speed : g.player.speed);
    this.dist += mps;
    if (v) { this.top = Math.max(this.top, mps * 3.6); this.veh[name] = (this.veh[name] ?? 0) + 1; }
    if (name !== this.vehicle) { this.vehicle = name; if (name) this.event('vehicle', name); }
    const place = document.getElementById('place')?.textContent?.trim();
    if (place) this.places[place] = (this.places[place] ?? 0) + 1;
  }
  private body(ev: Ev[]) {
    const c = this.cap, nav = navigator as unknown as { deviceMemory?: number; connection?: { effectiveType?: string } };
    let ref = '';
    try { const h = document.referrer && new URL(document.referrer).hostname; if (h && h !== location.hostname) ref = h; } catch { /* odd referrer */ }
    return {
      pid: this.profile.id, sid: this.sid, name: this.profile.name,
      dev: { model: this.model, gpu: c.renderer, accel: c.accel, cores: c.cores, mem: nav.deviceMemory, screen: `${c.screenW}x${c.screenH}`, dpr: c.dpr, touch: c.mobile,
        lang: navigator.language, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, net: nav.connection?.effectiveType },
      s: { play: this.play, dist: this.dist, top: this.top, fps: this.play ? this.fpsSum / this.play : 0, fpsMin: this.fpsMin, load: this.loadMs,
        gfx: this.game()?.gfx.preset, ref, n: this.n, veh: this.veh, places: this.places },
      ev: ev.map((e) => ({ ago: Date.now() - e.at, k: e.k, d: e.d })),
    };
  }
  async send() {
    if (this.busy) return;
    this.busy = true;
    this.keep();
    const ev = this.ev; this.ev = [];
    if (!(await post(this.body(ev)))) this.ev = [...ev, ...this.ev].slice(-60);
    this.busy = false;
  }
  private beacon() {
    this.keep();
    if (navigator.sendBeacon('/api/t', JSON.stringify(this.body(this.ev)))) this.ev = [];
  }
}

let tracker: Tracker | null = null;

/** start sending, if the player has agreed (now or on an earlier visit) */
export function startStats(cap: Capabilities, game: () => Game | null) {
  const p = loadProfile();
  if (!tracker && p?.ok && statsOn()) tracker = new Tracker(p, cap, game);
}
export function setLoadTime(ms: number) { if (tracker) tracker.loadMs = ms; }
export function agree(name: string): Profile {
  const p = saveProfile({ ok: true, id: loadProfile()?.id || crypto.randomUUID(), name: name.trim().slice(0, 24) });
  if (tracker) { tracker.profile = p; void tracker.send(); }
  return p;
}
/** taken back: stop sending, and ask the server to remove what it has */
export function decline(): Profile {
  const old = loadProfile();
  tracker?.stop(); tracker = null;
  try { sessionStorage.removeItem(VISIT); } catch { /* storage off */ }
  if (old?.ok) void post({ forget: true, pid: old.id });
  return saveProfile({ ok: false, id: '', name: '' });
}
