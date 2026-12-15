'use client';
/* Front-end screens: loading, hardware-acceleration notice, graphics error, character introduction card, main menu,
   developer card, controls, credits, pause menu. One visual language: charcoal glass, white type, one muted gold
   accent; condensed display face for titles, a clean sans for everything else. */

import { useEffect, useRef, useState } from 'react';
import { useMenuNav } from './nav';
import type { LoadProgress } from '@/game/progress';
import { STAGES } from '@/game/progress';
import type { Capabilities } from '@/game/capability';
import { ACCEL_STEPS, browserFamily, short } from '@/game/capability';

export const PORTFOLIO = 'https://portfolio-gilt-six-32.vercel.app';
export const HERO = { name: 'Puneet Superstar', line: 'Born in the lanes of Old Delhi. Now the whole city knows the name.' };

/* ---------------------------------------------------------------- shared bits */

export function Wordmark({ size = 'l', heading }: { size?: 's' | 'l'; heading?: boolean }) {
  const Title = heading ? 'h1' : 'div';   // the loading screen carries the page's one main heading
  return (
    <div className={`wordmark ${size}`}>
      <div className="wm-kicker">NEW DELHI</div>
      <Title className="wm-title">DELHI <span>OVERDRIVE</span></Title>
      <div className="wm-rule" />
    </div>
  );
}

export function DevCredit() {
  return <div className="devcredit">Developed by <b>Puneet</b></div>;
}

/** Opens in a new tab so the game keeps loading. Also how search engines reach the information pages. */
function AboutLink() {
  return <a className="linkbtn" href="/delhi-game" target="_blank" rel="noopener">About the game</a>;
}

/* ---------------------------------------------------------------- loading */

interface Clip { video?: string; poster: string; place: string; sub: string }
const TIPS = [
  'Hold T or Tab for the weapon wheel. Point at a weapon and let go to take it.',
  'Space while driving pulls the handbrake: flick it into a corner to drift.',
  'E gets you into the nearest car through a front door. Hold it near a moving car to stop it.',
  'Esc pauses the game. Your progress is saved every 15 seconds for Continue.',
  'Graphics & Settings lets you change every option later, or run the performance test again.',
  'C changes the camera; V looks behind you while driving.',
  'Y lets you play as the person standing next to you.',
];

export function LoadingScreen({ prog, leaving }: { prog: LoadProgress | null; leaving: boolean }) {
  const [, force] = useState(0);
  const [clips, setClips] = useState<Clip[]>([]);
  const [ci, setCi] = useState(0);
  const [tip, setTip] = useState(0);
  useEffect(() => prog?.on(() => force((n) => n + 1)), [prog]);
  useEffect(() => {
    fetch('/cine/clips.json').then((r) => (r.ok ? r.json() : null)).then((j) => { if (j?.clips?.length) setClips(j.clips); }).catch(() => undefined);
    const t = setInterval(() => setTip((n) => (n + 1) % TIPS.length), 6500);
    return () => clearInterval(t);
  }, []);
  // one clip after another; each plays once, then the next fades in
  const next = () => setCi((n) => (clips.length ? (n + 1) % clips.length : 0));
  useEffect(() => {
    if (!clips.length || clips[ci]?.video) return;
    const t = setTimeout(next, 7000);   // stills hold for 7 s
    return () => clearTimeout(t);
  }, [ci, clips]); // eslint-disable-line react-hooks/exhaustive-deps

  const pct = Math.round((prog?.overall ?? 0) * 100);
  const mb = prog && prog.bytesTotal ? `${(Math.min(prog.bytesGot, prog.bytesTotal) / 1048576).toFixed(0)} / ${(prog.bytesTotal / 1048576).toFixed(0)} MB` : '';
  const cur = STAGES.find((s) => prog?.state[s.id] === 'run');
  const clip = clips[ci];
  return (
    <div id="loadscreen" className={leaving ? 'leaving' : ''}>
      <div className="ls-media">
        {clips.map((c, i) => (
          <div key={c.poster} className={`ls-clip ${i === ci ? 'on' : ''}`}>
            {c.video && Math.abs(i - ci) <= 1
              ? <video src={c.video} poster={c.poster} muted playsInline autoPlay={i === ci} preload={i === ci ? 'auto' : 'metadata'}
                  ref={(v) => { if (v && i === ci && v.paused) { v.currentTime = 0; v.play().catch(() => undefined); } }}
                  onEnded={i === ci ? next : undefined} />
              : <img src={c.poster} alt="" className="kb" />}
          </div>
        ))}
        {!clips.length && <div className="ls-empty" />}
      </div>
      <div className="ls-scrim" />
      <div className="ls-top"><Wordmark size="s" heading /><p className="ls-about">Free open-world driving game set in New Delhi</p></div>
      {clip && <div className="ls-place" key={clip.place}><div>{clip.place}</div><small>{clip.sub}</small></div>}
      <div className="ls-bottom">
        <div className="ls-tip"><span>TIP</span>{TIPS[tip]}</div>
        <div className="ls-status">
          <div className="ls-stage">{cur ? cur.label : pct >= 100 ? 'Ready' : 'Starting'}<i>{prog?.detail && cur ? ` · ${prog.detail}` : ''}</i></div>
          <div className="ls-num"><b>{pct}</b>%{mb && <small>{mb}</small>}</div>
        </div>
        <ol className="ls-steps">
          {STAGES.map((s) => <li key={s.id} className={prog?.state[s.id] ?? 'wait'}>{s.label}</li>)}
        </ol>
        <div className="ls-bar"><i style={{ transform: `scaleX(${(prog?.overall ?? 0).toFixed(4)})` }} /></div>
        <div className="ls-foot"><DevCredit /><span><AboutLink /> · Map data © OpenStreetMap contributors</span></div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- graphics problems */

export function GpuNotice({ cap, fatal, onRetry, onContinue, checking }: { cap: Capabilities; fatal: boolean; onRetry: () => void; onContinue?: () => void; checking: boolean }) {
  const fam = browserFamily(), help = ACCEL_STEPS[fam];
  const ref = useRef<HTMLDivElement>(null);
  useMenuNav(ref, null);
  const [copied, setCopied] = useState(false);
  const url = fam === 'edge' ? 'edge://settings/system' : fam === 'chrome' ? 'chrome://settings/system' : fam === 'opera' ? 'opera://settings/system' : '';
  return (
    <div className="gpunotice" ref={ref}>
      <div className="gn-card">
        <Wordmark size="s" />
        <h2>{fatal ? '3D graphics could not start' : 'Graphics acceleration looks switched off'}</h2>
        <p className="gn-lead">
          {fatal
            ? 'Your browser could not create a WebGL graphics context, which Delhi Overdrive needs to draw the city. This is usually because graphics acceleration is turned off, the graphics driver is blocked, or the browser is very old.'
            : 'Your browser is drawing 3D in software instead of on your graphics card. The game will run, but slowly. Turning graphics acceleration on usually makes it many times faster.'}
        </p>
        <p className="gn-why">Detected: {cap.accelWhy}{cap.renderer ? ` Renderer reported: ${short(cap.renderer)}.` : ''}</p>
        <div className="gn-steps">
          <h3>Turn it on in {help.name}</h3>
          <ol>{help.steps.map((s) => <li key={s}>{s}</li>)}</ol>
          {url && (
            <div className="gn-url">
              <code>{url}</code>
              <button data-nav onClick={() => { navigator.clipboard?.writeText(url).then(() => setCopied(true)).catch(() => undefined); }}>{copied ? 'Copied' : 'Copy address'}</button>
              <span>Paste it into the address bar (pages can't open browser settings themselves).</span>
            </div>
          )}
          <p className="gn-note">Menu names can differ a little between browser versions. A web page cannot switch this on for you.</p>
        </div>
        <div className="gn-actions">
          <button data-nav className="btn primary" onClick={onRetry} disabled={checking}>{checking ? 'Checking…' : 'Check again'}</button>
          {onContinue && <button data-nav className="btn" onClick={onContinue}>Continue anyway with Low settings</button>}
        </div>
        <div className="gn-foot"><DevCredit /><AboutLink /></div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- character introduction */

export function IntroOverlay({ card, onSkip }: { card: boolean; onSkip: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter') { e.preventDefault(); onSkip(); } };
    window.addEventListener('keydown', k);
    let prevA = false;
    let raf = 0;
    const poll = () => {
      raf = requestAnimationFrame(poll);
      const g = [...(navigator.getGamepads?.() ?? [])].find((p) => p && p.connected);
      const a = !!(g && (g.buttons[0]?.pressed || g.buttons[1]?.pressed || g.buttons[9]?.pressed));
      if (a && !prevA) onSkip();
      prevA = a;
    };
    raf = requestAnimationFrame(poll);
    return () => { window.removeEventListener('keydown', k); cancelAnimationFrame(raf); };
  }, [onSkip]);
  return (
    <div id="intro">
      <div className="bars top" /><div className="bars bot" />
      <div className={`namecard ${card ? 'show' : ''}`}>
        <div className="nc-kicker">INTRODUCING</div>
        <div className="nc-name">{HERO.name.toUpperCase()}</div>
        <div className="nc-rule" />
        <div className="nc-line">{HERO.line}</div>
      </div>
      <button className="skip" onClick={onSkip}>Skip <kbd>Space</kbd></button>
    </div>
  );
}

/* ---------------------------------------------------------------- main menu */

export interface MenuProps {
  save: { place: string; when: string; played: string } | null;
  onContinue: () => void;
  onNew: () => void;
  onSettings: () => void;
  onControls: () => void;
  onCredits: () => void; onPlayer?: () => void;
  onSupport: () => void;
  /** ask before replacing a save (off for browser automation, whose tools click #play once) */
  confirmNew: boolean;
  hidden: boolean;
}

export function MainMenu(p: MenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [confirm, setConfirm] = useState(false);
  useMenuNav(ref, confirm ? () => setConfirm(false) : null, !p.hidden);
  return (
    <div id="mainmenu" ref={ref} className={p.hidden ? 'away' : ''}>
      <div className="mm-left">
        <Wordmark />
        <nav className="mm-items">
          {p.save && (
            <button data-nav className="mm-item" onClick={p.onContinue}>
              <span>Continue</span><small>{p.save.place} · {p.save.when} · {p.save.played} played</small>
            </button>
          )}
          {!confirm ? (
            <button data-nav id="play" className="mm-item" onClick={() => (p.save && p.confirmNew ? setConfirm(true) : p.onNew())}><span>New Game</span></button>
          ) : (
            <div className="mm-confirm">
              <p>Start again at Sansad Bhavan? Your saved progress will be replaced when you next save.</p>
              <button data-nav id="play" className="btn primary" onClick={p.onNew}>Start new game</button>
              <button data-nav className="btn" onClick={() => setConfirm(false)}>Cancel</button>
            </div>
          )}
          <button data-nav className="mm-item" onClick={p.onSettings}><span>Graphics &amp; Settings</span></button>
          <button data-nav className="mm-item" onClick={p.onControls}><span>Controls</span></button>
          <button data-nav className="mm-item" onClick={p.onSupport}><span>Support Us</span></button>
          <DeveloperItem />
        </nav>
      </div>
      <div className="mm-foot">
        <DevCredit />
        <div className="mm-hints"><span className="kb-hint"><kbd>↑</kbd><kbd>↓</kbd> Select <kbd>Enter</kbd> Confirm</span><span className="pad-hint"><i className="pb">A</i> Select <i className="pb b">B</i> Back</span></div>
        <div className="mm-legal"><AboutLink /> · Map data © OpenStreetMap contributors · <button className="linkbtn" onClick={p.onCredits}>Credits</button>{p.onPlayer && <> · <button className="linkbtn" id="playerbtn" onClick={p.onPlayer}>Player &amp; privacy</button></>}</div>
      </div>
    </div>
  );
}

/** "Developer" item: hover (mouse) or press (touch, keyboard, controller) shows a small card beside it. */
function DeveloperItem() {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const hideT = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fine = typeof matchMedia !== 'undefined' && matchMedia('(hover: hover) and (pointer: fine)').matches;
  useEffect(() => {
    if (!open) return;
    const out = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    document.addEventListener('pointerdown', out);
    window.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('pointerdown', out); window.removeEventListener('keydown', esc, true); };
  }, [open]);
  const enter = () => { if (!fine) return; if (hideT.current) clearTimeout(hideT.current); setOpen(true); };
  const leave = () => { if (!fine) return; hideT.current = setTimeout(() => setOpen(false), 220); };
  return (
    <div className="dev-wrap" ref={wrap} onMouseEnter={enter} onMouseLeave={leave}>
      <button data-nav className={`mm-item ${open ? 'on' : ''}`} aria-expanded={open} aria-controls="devcard" onClick={() => setOpen((o) => (fine ? true : !o))}
        onBlur={(e) => { if (!wrap.current?.contains(e.relatedTarget as Node)) setOpen(false); }}>
        <span>Developer</span>
      </button>
      <div id="devcard" role="dialog" aria-label="Developer" className={`devcard ${open ? 'show' : ''}`}>
        <div className="dc-mono">P</div>
        <div className="dc-body">
          <div className="dc-name">Puneet</div>
          <div className="dc-role">Game Developer</div>
          <div className="dc-label">Portfolio</div>
          <a data-nav href={PORTFOLIO} target="_blank" rel="noopener noreferrer" className="dc-link" tabIndex={open ? 0 : -1}>
            portfolio-gilt-six-32.vercel.app <span aria-hidden>↗</span>
          </a>
        </div>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- panels: controls, credits */

export function Panel({ title, onBack, children, wide }: { title: string; onBack: () => void; children: React.ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useMenuNav(ref, onBack);
  return (
    <div className={`panel ${wide ? 'wide' : ''}`} ref={ref}>
      <div className="pn-head">
        <button data-nav className="back" onClick={onBack} aria-label="Back">‹</button>
        <h2>{title}</h2>
      </div>
      <div className="pn-body">{children}</div>
      <div className="pn-foot"><span className="kb-hint"><kbd>Esc</kbd> Back</span><span className="pad-hint"><i className="pb b">B</i> Back</span><DevCredit /></div>
    </div>
  );
}

const K = ({ children }: { children: React.ReactNode }) => <kbd>{children}</kbd>;
export function ControlsBody() {
  const col = (h: string, rows: [React.ReactNode, string][]) => (
    <div className="ctl-col"><h3>{h}</h3>{rows.map(([k, t], i) => <p key={i}><span className="keys">{k}</span><span>{t}</span></p>)}</div>
  );
  return (
    <div className="ctl-grid">
      {col('On foot', [[<><K>W</K><K>A</K><K>S</K><K>D</K></>, 'Move'], [<K>Shift</K>, 'Sprint'], [<K>Alt</K>, 'Walk (hold)'], [<K>Mouse</K>, 'Look around'], [<K>E</K>, 'Get in a vehicle'], [<K>Y</K>, 'Play as a passer-by']])}
      {col('Driving', [[<><K>W</K><K>S</K></>, 'Gas · brake, reverse'], [<><K>A</K><K>D</K></>, 'Steer'], [<K>Space</K>, 'Handbrake · drift'], [<><K>H</K><K>V</K></>, 'Horn · look behind'], [<><K>L</K><K>Z</K><K>X</K><K>B</K></>, 'Lights · indicators · hazards'], [<><K>O</K><K>I</K></>, 'Doors']])}
      {col('Weapons', [[<><K>T</K><K>Tab</K></>, 'Weapon wheel (hold)'], [<K>1 – 9</K>, 'Quick pick'], [<><K>0</K><K>Q</K></>, 'Fists · next · scroll'], [<K>Right mouse</K>, 'Aim · scroll to zoom'], [<><K>Left mouse</K><K>R</K></>, 'Shoot · reload'], [<><K>5 5</K><K>K</K></>, 'Sticky bomb · detonate']])}
      {col('Helicopter', [[<><K>Space</K><K>Shift</K></>, 'Climb · descend'], [<><K>W</K><K>S</K></>, 'Forward · back'], [<><K>A</K><K>D</K></>, 'Turn'], [<K>E</K>, 'Jump out (parachute)']])}
      {col('Game', [[<K>C</K>, 'Camera view'], [<K>N</K>, 'Day · night'], [<K>G</K>, 'Show · hide guide'], [<><K>M</K><K>F3</K></>, 'Sound · FPS counter'], [<K>Esc</K>, 'Pause menu']])}
      {col('Controller', [[<i className="pb">A</i>, 'Menus: select'], [<i className="pb b">B</i>, 'Menus: back'], [<i className="pb">✚</i>, 'Menus: move · change values'], [<i className="pb">LB</i>, 'Weapon wheel (hold, point with a stick)'], [<i className="pb">RB</i>, 'Next weapon in a group']])}
      <p className="ctl-note">Phones and tablets: on-screen stick and buttons appear automatically. Driving and walking with a controller are not supported yet; menus and the weapon wheel are.</p>
    </div>
  );
}

export function CreditsBody() {
  const [txt, setTxt] = useState('');
  useEffect(() => { fetch('/assets/CREDITS.txt').then((r) => r.text()).then(setTxt).catch(() => setTxt('')); }, []);
  return (
    <div className="credits">
      <div className="cr-dev">
        <div className="cr-k">GAME</div>
        <div className="cr-v">Delhi Overdrive</div>
        <div className="cr-k">DEVELOPED BY</div>
        <div className="cr-v">Puneet <small>Game Developer · <a href={PORTFOLIO} target="_blank" rel="noopener noreferrer">portfolio-gilt-six-32.vercel.app ↗</a></small></div>
        <div className="cr-k">MAP DATA</div>
        <div className="cr-v small">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap contributors</a>, available under the Open Database Licence (ODbL).</div>
      </div>
      <div className="cr-k">THIRD-PARTY ASSETS</div>
      <pre className="cr-list">{txt || 'Loading the credits list…'}</pre>
    </div>
  );
}

/* ---------------------------------------------------------------- support the game (UPI, voluntary) */

export const UPI = { id: '8527989270-2@axl', link: 'upi://pay?pa=8527989270-2%40axl&cu=INR', qr: '/assets/support/upi-qr.svg' };

export function SupportBody() {
  const [copied, setCopied] = useState<'' | 'ok' | 'fail'>('');
  // phones can't scan their own screen: offer to open a UPI app there instead (touch devices only)
  const touch = typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches;
  const copy = () => {
    const done = () => { setCopied('ok'); setTimeout(() => setCopied(''), 2200); };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(UPI.id).then(done).catch(() => setCopied('fail'));
    else setCopied('fail');
  };
  return (
    <div className="support">
      <div className="sp-text">
        <div className="sp-k">SUPPORT DEVELOPMENT</div>
        <h3>Help keep Delhi Overdrive growing</h3>
        <p>Delhi Overdrive is free to play and built by one developer. If you enjoy it and would like to back new areas, vehicles and updates, you can contribute any amount through UPI.</p>
        <p className="sp-free">Contributing is completely voluntary. Every part of the game stays free, whether you contribute or not.</p>
        <div className="sp-steps">
          <div className="sp-k">SCAN &amp; PAY</div>
          <ol>
            <li>Open any UPI app: Google Pay, PhonePe, Paytm, BHIM or your bank&apos;s app.</li>
            <li>Scan the code, or pay to the UPI ID below.</li>
            <li>Enter any amount you like and confirm in your app.</li>
          </ol>
        </div>
        <div className="sp-id">
          <div><span>UPI ID</span><code>{UPI.id}</code></div>
          <button data-nav className="btn" onClick={copy}>{copied === 'ok' ? 'Copied' : copied === 'fail' ? 'Select and copy it' : 'Copy UPI ID'}</button>
        </div>
        {touch && <a data-nav className="btn sp-app" href={UPI.link}>Open a UPI app</a>}
        <p className="sp-thanks">Thank you. Every contribution goes straight back into building the game, and it is genuinely appreciated.<span>Puneet</span></p>
      </div>
      <figure className="sp-qr">
        <div className="sp-tile"><img src={UPI.qr} alt={`UPI QR code for ${UPI.id}`} width={296} height={296} draggable={false} /></div>
        <figcaption><b>Scan &amp; Pay</b><span>Works with any UPI app · Payments in INR</span></figcaption>
      </figure>
    </div>
  );
}

/* ---------------------------------------------------------------- pause menu */

export function PauseMenu({ onResume, onSettings, onControls, onQuit }: { onResume: () => void; onSettings: () => void; onControls: () => void; onQuit: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useMenuNav(ref, onResume);
  return (
    <div id="pausemenu" ref={ref}>
      <div className="pm-left">
        <div className="pm-kicker">GAME PAUSED</div>
        <Wordmark size="s" />
        <nav className="mm-items">
          <button data-nav id="resume" className="mm-item" onClick={onResume}><span>Resume</span></button>
          <button data-nav className="mm-item" onClick={onSettings}><span>Graphics &amp; Settings</span></button>
          <button data-nav className="mm-item" onClick={onControls}><span>Controls</span></button>
          <button data-nav className="mm-item" onClick={onQuit}><span>Save &amp; Quit to Main Menu</span></button>
        </nav>
      </div>
      <div className="mm-foot">
        <DevCredit />
        <div className="mm-hints"><span className="kb-hint"><kbd>Esc</kbd> Resume</span><span className="pad-hint"><i className="pb b">B</i> Resume</span></div>
        <div className="mm-legal">Map data © OpenStreetMap contributors</div>
      </div>
    </div>
  );
}
