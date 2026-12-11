/* Real loading progress. Two kinds of work, both measured:
   - downloads: bytes actually received for each file (a counting wrapper round fetch, and the three.js loading
     manager for images), against the file sizes listed in /assets/manifest.json (written at build time by
     tools/asset-manifest.mjs);
   - work on this computer (building the city, preparing shaders, sending textures to the graphics card): each a
     stage that reports its own share done where it can be counted, else only "working" and "done".
   The bar is the weighted sum and never moves backwards. Nothing is faked: a stage is only ever done when the
   code it stands for has finished. */

import * as THREE from 'three';

export type StageId = 'app' | 'engine' | 'data' | 'textures' | 'models' | 'audio' | 'world' | 'life' | 'shaders' | 'upload';
export interface StageInfo { id: StageId; label: string; weight: number; prefixes?: string[] }

export const STAGES: StageInfo[] = [
  { id: 'app', label: 'Game code', weight: 3 },
  { id: 'engine', label: 'Rendering engine', weight: 2 },
  { id: 'data', label: 'Map of New Delhi', weight: 4, prefixes: ['/map.json', '/estate.json'] },
  { id: 'textures', label: 'Textures, materials and sky', weight: 7, prefixes: ['/assets/tex/', '/assets/sky/'] },
  { id: 'models', label: 'Characters, vehicles and weapons', weight: 46, prefixes: ['/assets/models/'] },
  { id: 'audio', label: 'Audio engine', weight: 1 },
  { id: 'world', label: 'Building the city', weight: 12 },
  { id: 'life', label: 'People, traffic and Parliament', weight: 7 },
  { id: 'shaders', label: 'Shaders', weight: 10 },
  { id: 'upload', label: 'Graphics card upload', weight: 8 },
];

export type StageState = 'wait' | 'run' | 'done';

export class LoadProgress {
  state: Record<StageId, StageState> = Object.fromEntries(STAGES.map((s) => [s.id, 'wait'])) as Record<StageId, StageState>;
  frac: Record<StageId, number> = Object.fromEntries(STAGES.map((s) => [s.id, 0])) as Record<StageId, number>;
  /** detail line under the bar (what is happening right now) */
  detail = '';
  private sizes: Record<string, number> = {};
  private got = new Map<string, number>();
  private shown = 0;
  private listeners: (() => void)[] = [];
  private queued = false;
  bytesGot = 0;
  t0 = performance.now();

  /** start counting downloads; call once, before the game code loads its files */
  async install(base = '') {
    try {
      const r = await fetch(`${base}/assets/manifest.json`, { cache: 'no-cache' });
      if (r.ok) this.sizes = ((await r.json()) as { files: Record<string, number> }).files ?? {};
    } catch { /* no manifest (dev): stages still finish honestly, downloads just show as working */ }
    const self = this, orig = window.fetch.bind(window);
    window.fetch = async function (input: RequestInfo | URL, init?: RequestInit) {
      const res = await orig(input, init);
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const path = self.pathOf(url);
      if (!path || !self.watch(path) || !res.body || !res.ok) return res;
      const reader = res.body.getReader();
      const body = new ReadableStream<Uint8Array>({
        async pull(ctl) {
          const { done, value } = await reader.read();
          if (done) { ctl.close(); return; }
          self.add(path, value.byteLength);
          ctl.enqueue(value);
        },
        cancel(r) { return reader.cancel(r); },
      });
      return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
    } as typeof window.fetch;
    this.restoreFetch = () => { window.fetch = orig; };
    // images (TextureLoader uses <img>, not fetch): counted whole when each one finishes
    const mgr = THREE.DefaultLoadingManager, prevEnd = mgr.onProgress;
    mgr.onProgress = (url, a, b) => {
      prevEnd?.(url, a, b);
      const path = this.pathOf(url);
      if (path && this.watch(path) && !this.got.has(path)) this.add(path, this.sizes[path] ?? 0);
    };
  }
  restoreFetch = () => {};

  private pathOf(url: string) { try { return new URL(url, location.href).pathname; } catch { return ''; } }
  private watch(path: string) { return STAGES.some((s) => s.prefixes?.some((p) => path.startsWith(p))); }
  private add(path: string, n: number) {
    const cur = this.got.get(path) ?? 0, cap = this.sizes[path] ?? Infinity;
    const next = Math.min(cap, cur + n);
    this.bytesGot += next - cur;
    this.got.set(path, next);
    for (const s of STAGES) if (s.prefixes?.some((p) => path.startsWith(p)) && this.state[s.id] !== 'done') {
      const exp = this.expected(s);
      if (exp > 0) this.frac[s.id] = Math.min(0.99, this.received(s) / exp);
    }
    this.emit();
  }
  private expected(s: StageInfo) { let t = 0; for (const k in this.sizes) if (s.prefixes!.some((p) => k.startsWith(p))) t += this.sizes[k]; return t; }
  private received(s: StageInfo) { let t = 0; for (const [k, v] of this.got) if (s.prefixes!.some((p) => k.startsWith(p))) t += v; return t; }
  /** total bytes the listed downloads add up to (for "x of y MB") */
  get bytesTotal() { let t = 0; for (const s of STAGES) if (s.prefixes) t += this.expected(s); return t; }

  begin(id: StageId, detail?: string) { if (this.state[id] === 'wait') this.state[id] = 'run'; if (detail !== undefined) this.detail = detail; this.emit(); }
  set(id: StageId, f: number, detail?: string) { this.state[id] = 'run'; this.frac[id] = Math.max(this.frac[id], Math.min(0.99, f)); if (detail !== undefined) this.detail = detail; this.emit(); }
  done(id: StageId) { this.state[id] = 'done'; this.frac[id] = 1; this.emit(); }

  /** 0..1 overall, never moving backwards */
  get overall() {
    let w = 0, d = 0;
    for (const s of STAGES) { w += s.weight; d += s.weight * this.frac[s.id]; }
    this.shown = Math.max(this.shown, d / w);
    return this.shown;
  }

  on(f: () => void) { this.listeners.push(f); return () => { this.listeners = this.listeners.filter((x) => x !== f); }; }
  private emit() {
    if (this.queued) return;
    this.queued = true;
    setTimeout(() => { this.queued = false; for (const f of this.listeners) f(); }, 60);
  }
}

/** let the page draw a frame (the loading screen keeps moving between long pieces of work) */
export const nextFrame = () => new Promise<void>((r) => { requestAnimationFrame(() => r()); setTimeout(r, 50); });
