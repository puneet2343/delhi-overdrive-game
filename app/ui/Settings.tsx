'use client';
/* Graphics setup (first start, before playing) and the full Graphics & Settings panel. Every option here changes the
   running renderer (game.applyGraphics); nothing is decorative. */

import { useEffect, useRef, useState } from 'react';
import { useMenuNav } from './nav';
import { Wordmark, DevCredit } from './screens';
import type { Game } from '@/game/game';
import type { Capabilities } from '@/game/capability';
import { short } from '@/game/capability';
import { OPTIONS, PRESET_INFO, PRESET_ORDER, presetSettings, matchPreset, saveGraphics, type Graphics, type PresetName, type Prefs, type OptionDef } from '@/game/gfx';

export type Bench = Awaited<ReturnType<Game['benchmark']>>;

/* ---------------------------------------------------------------- system facts (no guessing) */

export function SystemFacts({ cap, bench }: { cap: Capabilities; bench: Bench | null }) {
  const row = (k: string, v: React.ReactNode, ok?: boolean | null) => (
    <div className="sf-row"><span>{k}</span><b className={ok === true ? 'ok' : ok === false ? 'bad' : ''}>{v}</b></div>
  );
  const accel = cap.accel === 'hardware' ? 'On (hardware)' : cap.accel === 'software' ? 'Off (software rendering)' : 'Unknown';
  return (
    <div className="sysfacts">
      {row('Graphics acceleration', accel, cap.accel === 'hardware' ? true : cap.accel === 'software' ? false : null)}
      {row('WebGL', cap.webgl2 ? 'WebGL 2 (used by the game)' : cap.webgl1 ? 'WebGL 1 only' : 'Not available', cap.webgl2 ? true : cap.contextOk ? null : false)}
      {row('WebGPU', cap.webgpu === 'available' ? 'Available (not needed)' : cap.webgpu === 'fallback' ? 'Software fallback only' : cap.webgpu === 'unavailable' ? 'No adapter offered' : 'Not supported by this browser')}
      {row('Graphics chip', cap.renderer ? short(cap.renderer) : 'Not shown by the browser')}
      {row('Largest texture', cap.maxTexture ? `${cap.maxTexture} px` : '—')}
      {row('MSAA / anisotropic', `${cap.maxSamples || 0}x / ${cap.maxAniso}x`)}
      {row('HDR render targets', cap.floatTargets ? 'Yes' : 'No', cap.floatTargets)}
      {row('Display', `${Math.round(cap.viewW * cap.dpr)} × ${Math.round(cap.viewH * cap.dpr)} (pixel ratio ${cap.dpr.toFixed(2)})`)}
      {row('CPU threads', cap.cores ? String(cap.cores) : 'Not shown by the browser')}
      {bench && row('Simulation per frame', `${bench.simMs.toFixed(1)} ms`)}
      <p className="sf-note">The browser does not reveal video memory or the exact graphics card, so the game does not guess them: it measures real frame times instead.</p>
    </div>
  );
}

/* ---------------------------------------------------------------- the benchmark results */

function BenchTable({ bench, pick }: { bench: Bench; pick: PresetName }) {
  return (
    <div className="bench">
      {PRESET_ORDER.map((p) => {
        const r = bench.results[p], fps = Math.round(r.fps);
        return (
          <div key={p} className={`bn-row ${p === bench.recommended ? 'rec' : ''} ${p === pick ? 'pick' : ''}`}>
            <span>{PRESET_INFO[p].label}</span>
            <i><b style={{ width: `${Math.min(100, fps / 1.2)}%` }} /></i>
            <em>{fps >= 240 ? '240+' : fps} fps</em>
            <small>{r.p90.toFixed(1)} ms</small>
          </div>
        );
      })}
      <p className="bn-note">Estimated frame rate = graphics card time for the slowest tenth of test frames + simulation time. Vertical sync caps what you see at your display's refresh rate.</p>
    </div>
  );
}

/* ---------------------------------------------------------------- first start: graphics setup */

export function GraphicsSetup({ game, cap, onDone, onCustomize }: { game: Game; cap: Capabilities; onDone: (g: Graphics, bench: Bench | null) => void; onCustomize: (g: Graphics, bench: Bench | null) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [bench, setBench] = useState<Bench | null>(null);
  const [prog, setProg] = useState(0);
  const [label, setLabel] = useState('');
  const [choice, setChoice] = useState<'auto' | PresetName>('auto');
  const [running, setRunning] = useState(false);
  useMenuNav(ref, null, !running);
  const run = async () => {
    setRunning(true); setBench(null); setProg(0);
    const b = await game.benchmark((f, l) => { setProg(f); setLabel(l); });
    setBench(b); setRunning(false);
  };
  useEffect(() => { void run(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const pick: PresetName = choice === 'auto' ? (bench?.recommended ?? 'medium') : choice;
  const g = presetSettings(pick);
  // show what the choice looks like right away (behind the panel)
  useEffect(() => { if (!running) game.applyGraphics(g); }, [pick, running]); // eslint-disable-line react-hooks/exhaustive-deps
  const warnUltra = choice === 'ultra' && bench && bench.recommended !== 'ultra';
  return (
    <div className="setup" ref={ref}>
      <div className="st-card">
        <div className="st-head"><Wordmark size="s" /><div><div className="st-k">BEFORE YOU PLAY</div><h2>Graphics Setup</h2></div></div>
        <div className="st-cols">
          <section>
            <h3>Your system</h3>
            <SystemFacts cap={cap} bench={bench} />
          </section>
          <section>
            <h3>Performance test</h3>
            {running || !bench ? (
              <div className="st-run">
                <p>Drawing the real city at each quality level and timing every frame…</p>
                <div className="st-bar"><i style={{ transform: `scaleX(${prog.toFixed(3)})` }} /></div>
                <small>{label ? `Testing ${PRESET_INFO[label as PresetName]?.label ?? label}` : 'Starting'} · {Math.round(prog * 100)}%</small>
              </div>
            ) : <BenchTable bench={bench} pick={pick} />}
            <h3 className="st-h3b">Quality</h3>
            <div className="st-presets">
              <button data-nav className={`chip ${choice === 'auto' ? 'on' : ''}`} disabled={running} onClick={() => setChoice('auto')}>
                Auto Detect<small>{bench ? `Recommended: ${PRESET_INFO[bench.recommended].label}` : 'Recommended'}</small>
              </button>
              {PRESET_ORDER.map((p) => (
                <button data-nav key={p} className={`chip ${choice === p ? 'on' : ''}`} disabled={running} onClick={() => setChoice(p)}>
                  {PRESET_INFO[p].label}{bench && <small>~{Math.min(240, Math.round(bench.results[p].fps))} fps</small>}
                </button>
              ))}
            </div>
            <p className="st-explain"><b>{PRESET_INFO[pick].label}.</b> {PRESET_INFO[pick].text}</p>
            {warnUltra && <p className="st-warn">The test suggests Ultra may not hold 60 fps here. Dynamic resolution is off on Ultra, so it may stutter.</p>}
          </section>
        </div>
        <div className="st-actions">
          <button data-nav className="btn" disabled={running} onClick={() => void run()}>Run test again</button>
          <button data-nav className="btn" disabled={running} onClick={() => onCustomize(g, bench)}>Customise…</button>
          <button data-nav className="btn primary" disabled={running} onClick={() => onDone(g, bench)}>Continue</button>
        </div>
        <div className="st-foot"><span>You can change all of this later in Graphics &amp; Settings.</span><DevCredit /></div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Graphics & Settings panel */

function OptionRow({ def, value, onChange }: { def: OptionDef; value: unknown; onChange: (v: unknown) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const vals = def.kind === 'toggle' ? [{ v: false, label: 'Off' }, { v: true, label: 'On' }] : def.values;
  const i = Math.max(0, vals.findIndex((x) => x.v === value));
  const step = (d: number) => onChange(vals[Math.max(0, Math.min(vals.length - 1, i + d))].v);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const l = () => step(-1), r = () => step(1);
    el.addEventListener('nav-left', l); el.addEventListener('nav-right', r);
    return () => { el.removeEventListener('nav-left', l); el.removeEventListener('nav-right', r); };
  });
  return (
    <div className="opt" ref={ref} data-nav tabIndex={0} onClick={(e) => { if (e.target === ref.current) step(1); }}>
      <div className="opt-l"><span>{def.label}</span><small>{def.help}</small></div>
      <div className="opt-v">
        <button tabIndex={-1} aria-label="Lower" disabled={i === 0} onClick={() => step(-1)}>‹</button>
        <span>{vals[i]?.label}</span>
        <button tabIndex={-1} aria-label="Higher" disabled={i === vals.length - 1} onClick={() => step(1)}>›</button>
        <i className="pips">{vals.map((_, k) => <b key={k} className={k === i ? 'on' : ''} />)}</i>
      </div>
    </div>
  );
}

export function SettingsBody({ game, cap, bench, prefs, setPrefs, onRecheck, onBench }: {
  game: Game; cap: Capabilities; bench: Bench | null; prefs: Prefs; setPrefs: (p: Prefs) => void; onRecheck: () => void; onBench: (b: Bench) => void;
}) {
  const [tab, setTab] = useState<'graphics' | 'game' | 'system'>('graphics');
  const [g, setG] = useState<Graphics>({ ...game.gfx });
  const [running, setRunning] = useState(false);
  const [prog, setProg] = useState(0);
  const apply = (n: Graphics) => { n.preset = matchPreset(n); setG(n); game.applyGraphics(n); saveGraphics(n); };
  const set = (k: keyof Graphics, v: unknown) => apply({ ...g, [k]: v } as Graphics);
  const rerun = async () => {
    setRunning(true);
    const b = await game.benchmark((f) => setProg(f));
    setRunning(false); onBench(b);
  };
  const [fs, setFs] = useState(typeof document !== 'undefined' && !!document.fullscreenElement);
  useEffect(() => { const f = () => setFs(!!document.fullscreenElement); document.addEventListener('fullscreenchange', f); return () => document.removeEventListener('fullscreenchange', f); }, []);
  const tabBtn = (t: typeof tab, l: string) => <button data-nav className={`tab ${tab === t ? 'on' : ''}`} onClick={() => setTab(t)}>{l}</button>;
  return (
    <div className="settings">
      <div className="tabs">{tabBtn('graphics', 'Graphics')}{tabBtn('game', 'Display & Game')}{tabBtn('system', 'System')}</div>
      {tab === 'graphics' && (
        <div className="set-body">
          <div className="st-presets">
            <button data-nav className={`chip ${bench && g.preset === bench.recommended ? 'on rec' : ''}`} disabled={!bench}
              onClick={() => bench && apply(presetSettings(bench.recommended))}>
              Auto Detect<small>{bench ? PRESET_INFO[bench.recommended].label : 'run the test'}</small>
            </button>
            {PRESET_ORDER.map((p) => <button data-nav key={p} className={`chip ${g.preset === p ? 'on' : ''}`} onClick={() => apply(presetSettings(p))}>{PRESET_INFO[p].label}</button>)}
            <span className={`chip ghost ${g.preset === 'custom' ? 'on' : ''}`}>Custom</span>
          </div>
          <p className="st-explain">{g.preset === 'custom' ? 'Your own mix of settings.' : PRESET_INFO[g.preset as PresetName].text}</p>
          {OPTIONS.map((grp) => (
            <div key={grp.group} className="optgroup">
              <h4>{grp.group}</h4>
              {grp.items.map((d) => <OptionRow key={d.key} def={d} value={g[d.key]} onChange={(v) => set(d.key, v)} />)}
              {grp.group === 'Display' && (
                <div className="opt static"><div className="opt-l"><span>Vertical sync</span><small>Browsers always draw in step with the display, so tearing never happens; it cannot be switched off from a web page.</small></div><div className="opt-v"><span>Always on</span></div></div>
              )}
            </div>
          ))}
        </div>
      )}
      {tab === 'game' && (
        <div className="set-body">
          <div className="optgroup">
            <h4>Display</h4>
            <div className="opt" data-nav tabIndex={0} onClick={() => { if (document.fullscreenElement) void document.exitFullscreen(); else void document.documentElement.requestFullscreen?.().catch(() => undefined); }}>
              <div className="opt-l"><span>Full screen</span><small>Fill the whole screen (Esc leaves full screen in most browsers).</small></div>
              <div className="opt-v"><span>{fs ? 'On' : 'Off'}</span></div>
            </div>
            <Toggle label="FPS counter" help="Frame rate, quality and render resolution in the corner (also F3)." on={prefs.showFps} set={(v) => { setPrefs({ ...prefs, showFps: v }); game.showFps = v; }} />
            <Toggle label="Controls guide" help="The key list on the right while playing (also G)." on={prefs.guide} set={(v) => { setPrefs({ ...prefs, guide: v }); document.getElementById('guide')?.classList.toggle('hidden', !v); }} />
          </div>
          <div className="optgroup">
            <h4>Start</h4>
            <Toggle label="Play the introduction" help="Show the character introduction every time the game starts (it always shows the first time)." on={prefs.playIntro} set={(v) => setPrefs({ ...prefs, playIntro: v })} />
          </div>
          <div className="optgroup">
            <h4>Sound</h4>
            <OptionRow def={{ key: 'effects', kind: 'choice', label: 'Master volume', help: 'Engines, tyres, sirens, guns and the city.', values: [0, 0.2, 0.4, 0.6, 0.8, 1].map((v) => ({ v, label: `${Math.round(v * 100)}%` })) }}
              value={prefs.volume} onChange={(v) => { setPrefs({ ...prefs, volume: v as number }); game.setVolume(v as number); }} />
          </div>
        </div>
      )}
      {tab === 'system' && (
        <div className="set-body">
          <SystemFacts cap={cap} bench={bench} />
          {cap.accel === 'software' && <p className="st-warn">Graphics acceleration looks off: the game is drawing in software. See the steps on Check again.</p>}
          <div className="st-actions left">
            <button data-nav className="btn" onClick={onRecheck}>Check graphics acceleration again</button>
            <button data-nav className="btn" disabled={running} onClick={() => void rerun()}>{running ? `Testing… ${Math.round(prog * 100)}%` : 'Run performance test'}</button>
          </div>
          {bench && <BenchTable bench={bench} pick={(g.preset === 'custom' ? bench.recommended : g.preset) as PresetName} />}
        </div>
      )}
    </div>
  );
}

function Toggle({ label, help, on, set }: { label: string; help: string; on: boolean; set: (v: boolean) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current; if (!el) return;
    const l = () => set(false), r = () => set(true);
    el.addEventListener('nav-left', l); el.addEventListener('nav-right', r);
    return () => { el.removeEventListener('nav-left', l); el.removeEventListener('nav-right', r); };
  });
  return (
    <div className="opt" ref={ref} data-nav tabIndex={0} onClick={() => set(!on)}>
      <div className="opt-l"><span>{label}</span><small>{help}</small></div>
      <div className="opt-v"><span className={`sw ${on ? 'on' : ''}`}><i /></span><span>{on ? 'On' : 'Off'}</span></div>
    </div>
  );
}

export { useMenuNav };
