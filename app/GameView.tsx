'use client';
/* The whole flow from the first frame to playing:
     graphics check -> (help screen if acceleration is off / WebGL fails) -> cinematic loading with real progress
     -> character introduction (first start, skippable) -> graphics setup with a benchmark (first start)
     -> main menu over the live city -> game (pause menu, settings, back to the menu).
   Browser automation (navigator.webdriver, the project's test tools) goes straight to the menu unless the URL has
   ?flow=full, so the existing probes keep working. */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Game } from '@/game/game';
import { detectCapabilities, type Capabilities } from '@/game/capability';
import { LoadProgress } from '@/game/progress';
import { loadGraphics, saveGraphics, loadPrefs, savePrefs, presetSettings, type Graphics, type Prefs } from '@/game/gfx';
import { loadSave, ago, type SaveData } from '@/game/save';
import { LoadingScreen, GpuNotice, IntroOverlay, MainMenu, PauseMenu, Panel, ControlsBody, CreditsBody, SupportBody } from './ui/screens';
import { GraphicsSetup, SettingsBody, type Bench } from './ui/Settings';
import { PlayerCard } from './ui/player';
import { agree, countAnon, decline, loadProfile, setLoadTime, startStats, statsOn, type Profile } from '@/telemetry';
import { stat } from '@/game/stats';
import './ui/ui.css';

type Phase = 'boot' | 'gpu' | 'loading' | 'intro' | 'setup' | 'menu' | 'playing' | 'error';
type Overlay = null | 'settings' | 'controls' | 'credits' | 'support';

export default function GameView() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const gameRef = useRef<Game | null>(null);
  const [phase, setPhase] = useState<Phase>('boot');
  const [cap, setCap] = useState<Capabilities | null>(null);
  const [checking, setChecking] = useState(false);
  const [prog, setProg] = useState<LoadProgress | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [card, setCard] = useState(false);
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [paused, setPaused] = useState(false);
  const [prefs, setPrefsState] = useState<Prefs | null>(null);
  const [bench, setBench] = useState<Bench | null>(null);
  const [save, setSave] = useState<SaveData | null>(null);
  const [err, setErr] = useState('');
  /** player card; null = stats are not used here (static build, tests) */
  const [player, setPlayer] = useState<{ profile: Profile | null; open: boolean } | null>(null);
  const loadMs = useRef(0);
  const auto = useRef(false);
  const started = useRef(false);

  const setPrefs = useCallback((p: Prefs) => { setPrefsState(p); savePrefs(p); }, []);

  /* ---- 1. what can this browser do? */
  const check = useCallback(async () => {
    setChecking(true);
    const c = await detectCapabilities();
    setCap(c); setChecking(false);
    return c;
  }, []);

  /* ---- 2. load the game (real progress) */
  const load = useCallback(async (c: Capabilities, forceLow = false) => {
    if (started.current) return;
    started.current = true;
    setPhase('loading');
    const p = new LoadProgress(), t0 = performance.now();
    startStats(c, () => gameRef.current);
    setProg(p);
    p.begin('app', 'Loading the game code');
    await p.install(process.env.NEXT_PUBLIC_BASE_PATH || '');
    let pf = loadPrefs();
    try {
      const { Game } = await import('@/game/game');
      p.done('app');
      p.begin('engine', 'Starting the renderer');
      if (!canvasRef.current) return;
      const saved = forceLow ? presetSettings('low') : loadGraphics();
      const game = new Game(canvasRef.current, saved ?? (c.accel === 'software' ? presetSettings('low') : undefined),
        { hdr: c.webgl2 && c.floatTargets, maxSamples: c.maxSamples || 4 });
      gameRef.current = game;
      game.showFps = game.showFps || pf.showFps;
      game.setVolume(pf.volume);
      game.onIntroCard = setCard;
      game.onPause = (q) => { setPaused(q); if (!q) setOverlay(null); };
      await game.init(p);
      p.restoreFetch();
      if (!pf.guide) document.getElementById('guide')?.classList.add('hidden');
      setSave(loadSave());
      loadMs.current = performance.now() - t0;
      setLoadTime(loadMs.current);
      if (statsOn()) { const pr = loadProfile(); setPlayer({ profile: pr, open: !pr?.ok }); if (!pr?.ok) countAnon('open'); }
      const wantIntro = !auto.current && (!pf.introSeen || pf.playIntro);
      const wantSetup = !auto.current && !pf.setupDone;
      game.onIntroEnd = () => setPhase(wantSetup ? 'setup' : 'menu');
      if (wantIntro) { pf = { ...pf, introSeen: true }; setPrefs(pf); }
      else setPrefsState(pf);
      // the loading screen fades away over the first frames of the live city
      setLeaving(true);
      game.attract(wantIntro);
      setPhase(wantIntro ? 'intro' : wantSetup ? 'setup' : 'menu');
      setTimeout(() => { setLeaving(false); setProg(null); }, 1100);
    } catch (e) {
      console.error(e);
      p.restoreFetch();
      stat('error', `could not start: ${e instanceof Error ? e.message : String(e)}`);
      setErr(e instanceof Error ? e.message : String(e));
      setPhase('error');
    }
  }, [setPrefs]);

  useEffect(() => {
    // keep the game's files on this computer after the first visit (public/sw.js): later starts skip the download
    if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    auto.current = !!navigator.webdriver && !/[?&]flow=full\b/.test(location.search);
    let alive = true;
    (async () => {
      const c = await check();
      if (!alive) return;
      if (!c.contextOk) { setPhase('gpu'); return; }
      if (c.accel === 'software' && !auto.current) { setPhase('gpu'); return; }
      void load(c);
    })();
    const hide = () => { if (document.visibilityState === 'hidden') gameRef.current?.saveNow(); };
    document.addEventListener('visibilitychange', hide);
    window.addEventListener('pagehide', hide);
    return () => { alive = false; document.removeEventListener('visibilitychange', hide); window.removeEventListener('pagehide', hide); gameRef.current?.dispose(); };
  }, [check, load]);

  /* ---- body classes: menus vs playing (HUD, keyboard navigation) */
  useEffect(() => {
    const b = document.body.classList;
    b.toggle('ingame', phase === 'playing');
    b.toggle('playing', phase === 'playing' && !paused);
    b.toggle('frontend', phase !== 'playing');
  }, [phase, paused]);
  useEffect(() => { if (gameRef.current) gameRef.current.uiLock = overlay !== null; }, [overlay]);

  const recheck = async () => {
    const c = await check();
    if (phase === 'gpu') {
      if (c.contextOk && c.accel !== 'software') void load(c);
    }
  };

  /** the game starts only after "Let’s start" on the player card */
  const locked = !!player && !player.profile?.ok;
  const play = (s: SaveData | null) => {
    const g = gameRef.current; if (!g || locked) return;
    setOverlay(null);
    setPhase('playing');
    g.start(s);
  };
  const quit = () => {
    const g = gameRef.current; if (!g) return;
    g.toMenu();
    setPaused(false); setOverlay(null);
    setSave(loadSave());
    setPhase('menu');
  };
  const skip = useCallback(() => gameRef.current?.skipIntro(), []);

  const settingsPanel = gameRef.current && cap && prefs && (
    <Panel title="Graphics & Settings" onBack={() => setOverlay(null)} wide>
      <SettingsBody game={gameRef.current} cap={cap} bench={bench} prefs={prefs} setPrefs={setPrefs} onRecheck={() => void check()} onBench={setBench} />
    </Panel>
  );
  const controlsPanel = <Panel title="Controls" onBack={() => setOverlay(null)} wide><ControlsBody /></Panel>;
  const creditsPanel = <Panel title="Credits" onBack={() => setOverlay(null)}><CreditsBody /></Panel>;
  const supportPanel = <Panel title="Support Us" onBack={() => setOverlay(null)} wide><SupportBody /></Panel>;
  const saveInfo = save ? { place: save.place || 'New Delhi', when: ago(save.at), played: fmtPlayed(save.played) } : null;

  return (
    <>
      <canvas id="game" ref={canvasRef} />
      <div id="cinefade" />

      <div id="hud" className={phase === 'playing' ? '' : 'hidden'}>
        <div id="topbar">
          <div id="place">Sansad Bhavan</div>
          <div id="stars" />
          <div id="copcall" />
          <div id="mute" className="hidden" title="Sound off (M)">🔇</div>
        </div>
        <div id="toast" />
        <div id="speedo"><span id="speed">0</span><small>km/h</small><div id="vehname">On foot</div></div>
        <canvas id="minimap" width={180} height={180} />
        <div id="hint" />
        <div id="banner" />
      </div>

      <div id="touch" className="hidden">
        <div id="stick"><div id="knob" /></div>
        <div id="tbtns">
          <button data-k="cam" className="tb small" style={{ gridArea: 'cam' }}>CAM</button>
          <button data-k="wpn" className="tb foot" style={{ gridArea: 'wpn' }}>WEAPON</button>
          <button data-k="aim" className="tb foot" style={{ gridArea: 'aim' }}>AIM</button>
          <button data-k="run" className="tb foot" style={{ gridArea: 'run' }}>RUN</button>
          <button data-k="fire" className="tb foot fire" style={{ gridArea: 'fire' }}>FIRE</button>
          <button data-k="horn" className="tb car" style={{ gridArea: 'horn' }}>HORN</button>
          <button data-k="brake" className="tb car brake" style={{ gridArea: 'brake' }}>BRAKE</button>
          <button data-k="brake" className="tb heli brake" style={{ gridArea: 'brake' }}>UP</button>
          <button data-k="run" className="tb heli" style={{ gridArea: 'down' }}>DOWN</button>
          <button data-k="enter" className="tb big" style={{ gridArea: 'enter' }}>ENTER</button>
        </div>
      </div>

      {(phase === 'boot' || phase === 'loading' || leaving) && <LoadingScreen prog={prog} leaving={leaving} />}

      {phase === 'gpu' && cap && (
        <GpuNotice cap={cap} fatal={!cap.contextOk} checking={checking} onRetry={() => void recheck()}
          onContinue={cap.contextOk ? () => void load(cap, true) : undefined} />
      )}

      {phase === 'error' && (
        <div className="gpunotice"><div className="gn-card">
          <h2>The game could not start</h2>
          <p className="gn-lead">Something went wrong while preparing the city. Reloading usually fixes it; if it keeps happening, try another browser (Chrome, Edge, Firefox, Safari).</p>
          <p className="gn-why">{err}</p>
          <div className="gn-actions"><button className="btn primary" onClick={() => location.reload()}>Reload</button></div>
        </div></div>
      )}

      {phase === 'intro' && <IntroOverlay card={card} onSkip={skip} />}

      {phase === 'setup' && gameRef.current && cap && (
        <GraphicsSetup game={gameRef.current} cap={cap}
          onDone={(g: Graphics, b) => { saveGraphics(g); gameRef.current?.applyGraphics(g); setBench(b); if (prefs) setPrefs({ ...prefs, setupDone: true }); setPhase('menu'); }}
          onCustomize={(g: Graphics, b) => { saveGraphics(g); gameRef.current?.applyGraphics(g); setBench(b); if (prefs) setPrefs({ ...prefs, setupDone: true }); setPhase('menu'); setOverlay('settings'); }} />
      )}

      {phase === 'menu' && (
        <>
          <div className="menu-scrim" />
          <MainMenu hidden={overlay !== null || locked} save={saveInfo} onContinue={() => play(save)} onNew={() => play(null)}
            onSettings={() => setOverlay('settings')} onControls={() => setOverlay('controls')} onCredits={() => setOverlay('credits')} onSupport={() => setOverlay('support')} onPlayer={player ? () => setPlayer({ ...player, open: true }) : undefined} confirmNew={!auto.current} />
          {player && (player.open || locked) && overlay === null && cap && (
            <PlayerCard profile={player.profile} onClose={!locked ? () => setPlayer({ ...player, open: false }) : undefined}
              onYes={(name) => { const profile = agree(name); startStats(cap, () => gameRef.current); setLoadTime(loadMs.current); setPlayer({ profile, open: false }); }}
              onStop={() => setPlayer({ profile: decline(), open: true })} />
          )}
        </>
      )}

      {phase === 'playing' && paused && (
        <>
          <div className="menu-scrim pause" />
          {!overlay && <PauseMenu onResume={() => gameRef.current?.setPaused(false)} onSettings={() => setOverlay('settings')} onControls={() => setOverlay('controls')} onQuit={quit} />}
        </>
      )}

      {(phase === 'menu' || (phase === 'playing' && paused)) && overlay === 'settings' && settingsPanel}
      {(phase === 'menu' || (phase === 'playing' && paused)) && overlay === 'controls' && controlsPanel}
      {phase === 'menu' && overlay === 'credits' && creditsPanel}
      {phase === 'menu' && overlay === 'support' && supportPanel}

      <div id="pause" className="hidden" />
    </>
  );
}

function fmtPlayed(s: number) {
  const m = Math.round((s || 0) / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}
